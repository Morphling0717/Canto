//! LAN Mobile Remote runtime hub:
//! - Persistent paired-device token store (`{data_dir}/remote_devices.json`, SHA-256 hashed at rest)
//! - Short-lived one-time QR pairing tickets (`pair_code`, 5-min TTL, rate-limited exchange)
//! - Active device WebSocket tracking & instant revocation broadcast
//! - Physical LAN network interface detection (filtering Clash/Mihomo TUN, Tailscale, WSL/Hyper-V/VMware)
//! - Pure-Rust mDNS responder (`canto.local` + `_canto-remote._tcp.local.`) & UDP LAN discovery (`:29581`)
//! - Windows Defender Firewall Private-profile status check & 1-click elevation repair

use dashmap::DashMap;
use parking_lot::{Mutex, RwLock};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::broadcast;
use uuid::Uuid;

pub const REMOTE_DEVICES_FILE: &str = "remote_devices.json";
pub const REMOTE_APK_REL_PATH: &str = "remote/canto-remote.apk";
pub const REMOTE_MDNS_HOST: &str = "canto.local";
pub const REMOTE_MDNS_SERVICE_TYPE: &str = "_canto-remote._tcp.local.";
pub const REMOTE_UDP_DISCOVERY_PORT: u16 = 29581;
pub const REMOTE_PROTOCOL_VERSION: u32 = 1;
pub const PAIR_TICKET_TTL_SECS: i64 = 300;
pub const FIREWALL_RULE_NAME: &str = "Canto LAN Remote";
const MAX_PAIRED_DEVICES: usize = 32;
const PAIR_RATE_LIMIT_MAX_FAILS: usize = 10;
const PAIR_RATE_LIMIT_WINDOW_SECS: u64 = 60;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NetworkInterfaceInfo {
    pub name: String,
    pub description: String,
    pub ip: String,
    pub is_wifi: bool,
    pub has_gateway: bool,
    pub is_virtual: bool,
    pub recommended: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairedRemoteDeviceRecord {
    pub id: String,
    pub name: String,
    pub platform: String,
    /// SHA-256 hex digest of the 256-bit `device_token` (plaintext token is NEVER persisted).
    pub token_sha256: String,
    pub created_at_ms: i64,
    pub last_seen_at_ms: i64,
    #[serde(default)]
    pub last_ip: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteDeviceView {
    pub id: String,
    pub name: String,
    pub platform: String,
    pub created_at_ms: i64,
    pub last_seen_at_ms: i64,
    pub last_ip: Option<String>,
    pub online: bool,
    pub active_connections: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemotePairingInfo {
    pub allow_lan_remote: bool,
    pub lan_listener_active: bool,
    pub server_port: u16,
    pub mdns_host: String,
    pub mdns_active: bool,
    pub preferred_ip: String,
    pub interfaces: Vec<NetworkInterfaceInfo>,
    pub pair_code: String,
    pub pair_expires_at_ms: i64,
    pub firewall_allowed: Option<bool>,
    pub apk_cached: bool,
    pub apk_mirror_url: Option<String>,
    pub devices: Vec<RemoteDeviceView>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairExchangeResult {
    pub device_id: String,
    pub device_token: String,
    pub device_name: String,
    pub platform: String,
    pub mdns_host: String,
    pub lan_ips: Vec<String>,
    pub port: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteDiscoverInfo {
    pub app: String,
    pub version: String,
    pub protocol_version: u32,
    pub mdns_host: String,
    pub preferred_ip: String,
    pub lan_ips: Vec<String>,
    pub port: u16,
    pub apk_available: bool,
    pub apk_download_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ApkTarget {
    LocalFile(PathBuf),
    MirrorUrl(String),
}

#[derive(Debug, Clone)]
struct PairingTicket {
    code: String,
    expires_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PairExchangeError {
    RateLimited,
    InvalidOrExpired,
}

struct MdnsHandle {
    daemon: mdns_sd::ServiceDaemon,
    fullname: Option<String>,
}

pub struct RemoteHub {
    data_dir: PathBuf,
    server_port: RwLock<u16>,
    allow_lan: RwLock<bool>,
    devices: RwLock<Vec<PairedRemoteDeviceRecord>>,
    active_ticket: Mutex<Option<PairingTicket>>,
    preferred_ip: RwLock<Option<String>>,
    online_counts: DashMap<String, usize>,
    revoked_tx: broadcast::Sender<String>,
    failed_pair_attempts: DashMap<String, Vec<Instant>>,
    mdns: Mutex<Option<MdnsHandle>>,
    udp_shutdown_tx: tokio::sync::watch::Sender<bool>,
    apk_mirror_url: RwLock<Option<String>>,
}

impl RemoteHub {
    /// Load persisted paired devices from `{data_dir}/remote_devices.json`.
    pub fn new(data_dir: PathBuf, server_port: u16, allow_lan: bool) -> Arc<Self> {
        let _ = std::fs::create_dir_all(&data_dir);
        let devices = load_devices_from_disk(&data_dir.join(REMOTE_DEVICES_FILE));
        let (revoked_tx, _) = broadcast::channel(64);
        let (udp_shutdown_tx, _) = tokio::sync::watch::channel(false);
        let mirror_from_env = std::env::var("CANTO_REMOTE_APK_URL")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| s.starts_with("https://") || s.starts_with("http://"));

        Arc::new(Self {
            data_dir,
            server_port: RwLock::new(server_port),
            allow_lan: RwLock::new(allow_lan),
            devices: RwLock::new(devices),
            active_ticket: Mutex::new(None),
            preferred_ip: RwLock::new(None),
            online_counts: DashMap::new(),
            revoked_tx,
            failed_pair_attempts: DashMap::new(),
            mdns: Mutex::new(None),
            udp_shutdown_tx,
            apk_mirror_url: RwLock::new(mirror_from_env),
        })
    }

    /// Cleanly unregister & shut down the mDNS responder and terminate the UDP LAN discovery socket.
    pub fn shutdown(&self) {
        let _ = self.udp_shutdown_tx.send(true);
        let mut slot = self.mdns.lock();
        if let Some(mut old) = slot.take() {
            if let Some(full) = old.fullname.take() {
                let _ = old.daemon.unregister(&full);
            }
            let _ = old.daemon.shutdown();
        }
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn server_port(&self) -> u16 {
        *self.server_port.read()
    }

    pub fn set_runtime_network(&self, server_port: u16, allow_lan: bool) {
        *self.server_port.write() = server_port;
        *self.allow_lan.write() = allow_lan;
    }

    pub fn allow_lan(&self) -> bool {
        *self.allow_lan.read()
    }

    pub fn set_apk_mirror_url(&self, url: Option<String>) {
        let cleaned = url
            .map(|s| s.trim().to_string())
            .filter(|s| s.starts_with("https://") || s.starts_with("http://"));
        *self.apk_mirror_url.write() = cleaned;
    }

    pub fn apk_mirror_url(&self) -> Option<String> {
        self.apk_mirror_url.read().clone()
    }

    pub fn local_apk_cache_path(&self) -> PathBuf {
        self.data_dir.join(REMOTE_APK_REL_PATH)
    }

    /// Resolve whether an Android native APK is currently distributable (local LAN cache first,
    /// then configured high-speed mirror URL). Returns `None` in Phase 1 before the Android app ships.
    pub fn apk_download_target(&self) -> Option<ApkTarget> {
        let local = self.local_apk_cache_path();
        if local.is_file() {
            return Some(ApkTarget::LocalFile(local));
        }
        self.apk_mirror_url().map(ApkTarget::MirrorUrl)
    }

    /// Start pure-Rust mDNS responder (`canto.local` + `_canto-remote._tcp.local.`)
    /// bound to the best detected physical LAN IPv4 interface.
    pub fn start_mdns(&self) {
        if !self.allow_lan() {
            return;
        }
        let ip = self.resolve_preferred_ip();
        let Ok(parsed_ip) = ip.parse::<Ipv4Addr>() else {
            return;
        };
        if parsed_ip.is_loopback() {
            return;
        }
        let port = self.server_port();
        let mut slot = self.mdns.lock();
        if let Some(mut old) = slot.take() {
            if let Some(full) = old.fullname.take() {
                let _ = old.daemon.unregister(&full);
            }
            let _ = old.daemon.shutdown();
        }
        match mdns_sd::ServiceDaemon::new() {
            Ok(daemon) => {
                let props = [
                    ("ver", env!("CARGO_PKG_VERSION")),
                    ("proto", "1"),
                    ("app", "Canto"),
                ];
                let host_fqdn = format!("{REMOTE_MDNS_HOST}.");
                match mdns_sd::ServiceInfo::new(
                    REMOTE_MDNS_SERVICE_TYPE,
                    "Canto",
                    &host_fqdn,
                    IpAddr::V4(parsed_ip),
                    port,
                    &props[..],
                ) {
                    Ok(info) => {
                        let fullname = info.get_fullname().to_string();
                        if let Err(err) = daemon.register(info) {
                            tracing::warn!(%err, "mDNS service registration failed; falling back to IP");
                            let _ = daemon.shutdown();
                        } else {
                            tracing::info!(%parsed_ip, port, host = REMOTE_MDNS_HOST, "mDNS remote service registered");
                            *slot = Some(MdnsHandle {
                                daemon,
                                fullname: Some(fullname),
                            });
                        }
                    }
                    Err(err) => {
                        tracing::warn!(%err, "Failed to build mDNS ServiceInfo");
                        let _ = daemon.shutdown();
                    }
                }
            }
            Err(err) => {
                tracing::warn!(%err, "Failed to start mDNS daemon; IP-direct pairing still works");
            }
        }
    }

    pub fn is_mdns_active(&self) -> bool {
        self.mdns.lock().is_some()
    }

    /// Spawn lightweight UDP LAN discovery responder (`0.0.0.0:29581`) so Phase 2 native Android app
    /// can auto-discover Canto even when a router blocks mDNS multicast.
    pub fn spawn_udp_discovery(self: &Arc<Self>) -> tokio::task::JoinHandle<()> {
        let hub = Arc::clone(self);
        tokio::spawn(async move {
            if !hub.allow_lan() {
                return;
            }
            let bind_addr = SocketAddr::from(([0, 0, 0, 0], REMOTE_UDP_DISCOVERY_PORT));
            let sock = match tokio::net::UdpSocket::bind(bind_addr).await {
                Ok(s) => s,
                Err(err) => {
                    tracing::debug!(%err, port = REMOTE_UDP_DISCOVERY_PORT, "UDP LAN discovery socket unavailable (optional)");
                    return;
                }
            };
            let _ = sock.set_broadcast(true);
            tracing::info!(port = REMOTE_UDP_DISCOVERY_PORT, "Canto UDP LAN discovery listening");
            let mut shutdown_rx = hub.udp_shutdown_tx.subscribe();
            let mut buf = [0u8; 256];
            loop {
                if *shutdown_rx.borrow() {
                    break;
                }
                let recv_res = tokio::select! {
                    _ = shutdown_rx.changed() => {
                        if *shutdown_rx.borrow() {
                            break;
                        }
                        continue;
                    }
                    r = sock.recv_from(&mut buf) => r,
                };
                let Ok((len, peer)) = recv_res else {
                    break;
                };
                if !hub.allow_lan() {
                    continue;
                }
                let msg = std::str::from_utf8(&buf[..len]).unwrap_or("").trim();
                if msg == "CANTO_DISCOVER_V1" {
                    let hub_bg = Arc::clone(&hub);
                    if let Ok(info) =
                        tokio::task::spawn_blocking(move || hub_bg.discover_info()).await
                    {
                        if let Ok(payload) = serde_json::to_vec(&info) {
                            let _ = sock.send_to(&payload, peer).await;
                        }
                    }
                }
            }
        })
    }

    pub fn discover_info(&self) -> RemoteDiscoverInfo {
        let ifaces = detect_lan_interfaces();
        let preferred_ip = self.resolve_preferred_ip_from(&ifaces);
        let lan_ips: Vec<String> = ifaces
            .iter()
            .filter(|i| !i.is_virtual)
            .map(|i| i.ip.clone())
            .collect();
        let apk_available = self.apk_download_target().is_some();
        RemoteDiscoverInfo {
            app: "Canto".to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
            protocol_version: REMOTE_PROTOCOL_VERSION,
            mdns_host: REMOTE_MDNS_HOST.to_string(),
            preferred_ip,
            lan_ips,
            port: self.server_port(),
            apk_available,
            apk_download_path: apk_available.then(|| "/download/canto-remote.apk".to_string()),
        }
    }

    pub fn resolve_preferred_ip(&self) -> String {
        let ifaces = detect_lan_interfaces();
        self.resolve_preferred_ip_from(&ifaces)
    }

    fn resolve_preferred_ip_from(&self, ifaces: &[NetworkInterfaceInfo]) -> String {
        if let Some(saved) = self.preferred_ip.read().clone() {
            if ifaces.iter().any(|i| i.ip == saved) {
                return saved;
            }
        }
        ifaces
            .iter()
            .find(|i| i.recommended)
            .or_else(|| ifaces.iter().find(|i| !i.is_virtual))
            .or_else(|| ifaces.first())
            .map(|i| i.ip.clone())
            .unwrap_or_else(|| "127.0.0.1".to_string())
    }

    pub fn set_preferred_ip(&self, ip: String) -> String {
        let trimmed = ip.trim().to_string();
        if trimmed.parse::<Ipv4Addr>().is_ok() {
            *self.preferred_ip.write() = Some(trimmed);
            self.start_mdns();
        }
        self.resolve_preferred_ip()
    }

    /// Return current valid short-lived pairing ticket, or issue a fresh 5-minute ticket.
    pub fn current_or_issue_ticket(&self) -> (String, i64) {
        let now = now_ms();
        let mut guard = self.active_ticket.lock();
        if let Some(ref t) = *guard {
            if t.expires_at_ms > now + 15_000 {
                return (t.code.clone(), t.expires_at_ms);
            }
        }
        let ticket = PairingTicket {
            code: random_hex_128(),
            expires_at_ms: now + PAIR_TICKET_TTL_SECS * 1000,
        };
        let out = (ticket.code.clone(), ticket.expires_at_ms);
        *guard = Some(ticket);
        out
    }

    /// Force-rotate the QR pairing ticket immediately (invalidating any previously shown QR code).
    pub fn refresh_pairing_ticket(&self) -> (String, i64) {
        let now = now_ms();
        let ticket = PairingTicket {
            code: random_hex_128(),
            expires_at_ms: now + PAIR_TICKET_TTL_SECS * 1000,
        };
        let out = (ticket.code.clone(), ticket.expires_at_ms);
        *self.active_ticket.lock() = Some(ticket);
        out
    }

    /// Exchange a valid short-lived `pair_code` for a persistent 256-bit `device_token`.
    /// Consumes the ticket on success so a photographed QR cannot be replayed.
    pub fn exchange_pairing_ticket(
        &self,
        pair_code: &str,
        device_name: Option<&str>,
        platform: Option<&str>,
        peer_ip: Option<String>,
    ) -> Result<PairExchangeResult, PairExchangeError> {
        let rate_key = peer_ip.clone().unwrap_or_else(|| "unknown".to_string());
        if self.is_rate_limited(&rate_key) {
            return Err(PairExchangeError::RateLimited);
        }

        let candidate = pair_code.trim();
        let now = now_ms();
        let valid = {
            let mut guard = self.active_ticket.lock();
            match guard.as_ref() {
                Some(t)
                    if t.expires_at_ms > now
                        && !candidate.is_empty()
                        && constant_time_eq(t.code.as_bytes(), candidate.as_bytes()) =>
                {
                    // Single-use: consume immediately upon successful verification.
                    *guard = None;
                    true
                }
                _ => false,
            }
        };

        if !valid {
            self.record_failed_pair_attempt(&rate_key);
            return Err(PairExchangeError::InvalidOrExpired);
        }

        let norm_platform = normalize_platform(platform.unwrap_or("other"));
        let clean_name = sanitize_device_name(device_name.unwrap_or(""), &norm_platform);
        let device_id = Uuid::new_v4().to_string();
        let device_token = random_hex_256();
        let token_sha256 = sha256_hex(&device_token);

        let record = PairedRemoteDeviceRecord {
            id: device_id.clone(),
            name: clean_name.clone(),
            platform: norm_platform.clone(),
            token_sha256,
            created_at_ms: now,
            last_seen_at_ms: now,
            last_ip: peer_ip,
        };

        {
            let mut list = self.devices.write();
            list.insert(0, record);
            if list.len() > MAX_PAIRED_DEVICES {
                list.truncate(MAX_PAIRED_DEVICES);
            }
            let _ = save_devices_to_disk(&self.data_dir.join(REMOTE_DEVICES_FILE), &list);
        }

        let ifaces = detect_lan_interfaces();
        let lan_ips: Vec<String> = ifaces
            .iter()
            .filter(|i| !i.is_virtual)
            .map(|i| i.ip.clone())
            .collect();

        Ok(PairExchangeResult {
            device_id,
            device_token,
            device_name: clean_name,
            platform: norm_platform,
            mdns_host: REMOTE_MDNS_HOST.to_string(),
            lan_ips,
            port: self.server_port(),
        })
    }

    /// Verify a persistent device token (constant-time SHA-256 comparison).
    /// Returns the paired `device_id` on match.
    pub fn verify_device_token(&self, candidate_token: &str) -> Option<String> {
        let trimmed = candidate_token.trim();
        if trimmed.len() < 32 {
            return None;
        }
        let digest = sha256_hex(trimmed);
        let list = self.devices.read();
        let mut matched: Option<String> = None;
        for dev in list.iter() {
            if constant_time_eq(dev.token_sha256.as_bytes(), digest.as_bytes()) {
                matched = Some(dev.id.clone());
            }
        }
        matched
    }

    pub fn touch_device_seen(&self, device_id: &str, peer_ip: Option<String>) {
        let now = now_ms();
        let mut should_save = false;
        {
            let mut list = self.devices.write();
            if let Some(dev) = list.iter_mut().find(|d| d.id == device_id) {
                let ip_changed = peer_ip.is_some() && dev.last_ip != peer_ip;
                if now - dev.last_seen_at_ms > 30_000 || ip_changed {
                    dev.last_seen_at_ms = now;
                    if peer_ip.is_some() {
                        dev.last_ip = peer_ip;
                    }
                    should_save = true;
                }
            }
        }
        if should_save {
            let list = self.devices.read();
            let _ = save_devices_to_disk(&self.data_dir.join(REMOTE_DEVICES_FILE), &list);
        }
    }

    pub fn mark_ws_connected(&self, device_id: &str, peer_ip: Option<String>) {
        self.online_counts
            .entry(device_id.to_string())
            .and_modify(|c| *c += 1)
            .or_insert(1);
        self.touch_device_seen(device_id, peer_ip);
    }

    pub fn mark_ws_disconnected(&self, device_id: &str) {
        let mut remove_entry = false;
        if let Some(mut entry) = self.online_counts.get_mut(device_id) {
            if *entry <= 1 {
                remove_entry = true;
            } else {
                *entry -= 1;
            }
        }
        if remove_entry {
            self.online_counts.remove(device_id);
        }
    }

    pub fn subscribe_revocations(&self) -> broadcast::Receiver<String> {
        self.revoked_tx.subscribe()
    }

    /// Revoke & delete a paired device, immediately notifying all active `/ws/control` tasks
    /// to drop any live connections held by that device.
    pub fn revoke_device(&self, device_id: &str) -> bool {
        let removed = {
            let mut list = self.devices.write();
            let before = list.len();
            list.retain(|d| d.id != device_id);
            let changed = list.len() != before;
            if changed {
                let _ = save_devices_to_disk(&self.data_dir.join(REMOTE_DEVICES_FILE), &list);
            }
            changed
        };
        if removed {
            self.online_counts.remove(device_id);
            let _ = self.revoked_tx.send(device_id.to_string());
        }
        removed
    }

    pub fn rename_device(&self, device_id: &str, new_name: &str) -> bool {
        let mut list = self.devices.write();
        if let Some(dev) = list.iter_mut().find(|d| d.id == device_id) {
            let clean = sanitize_device_name(new_name, &dev.platform);
            dev.name = clean;
            let _ = save_devices_to_disk(&self.data_dir.join(REMOTE_DEVICES_FILE), &list);
            return true;
        }
        false
    }

    pub fn list_device_views(&self) -> Vec<RemoteDeviceView> {
        let list = self.devices.read();
        list.iter()
            .map(|d| {
                let active_connections = self
                    .online_counts
                    .get(&d.id)
                    .map(|v| *v.value())
                    .unwrap_or(0);
                RemoteDeviceView {
                    id: d.id.clone(),
                    name: d.name.clone(),
                    platform: d.platform.clone(),
                    created_at_ms: d.created_at_ms,
                    last_seen_at_ms: d.last_seen_at_ms,
                    last_ip: d.last_ip.clone(),
                    online: active_connections > 0,
                    active_connections,
                }
            })
            .collect()
    }

    pub fn total_online_devices(&self) -> usize {
        self.online_counts
            .iter()
            .filter(|e| *e.value() > 0)
            .count()
    }

    pub fn pairing_info(&self, allow_lan_remote: bool, server_port: u16) -> RemotePairingInfo {
        let interfaces = detect_lan_interfaces();
        let preferred_ip = self.resolve_preferred_ip_from(&interfaces);
        let (pair_code, pair_expires_at_ms) = self.current_or_issue_ticket();
        RemotePairingInfo {
            allow_lan_remote,
            lan_listener_active: *self.allow_lan.read(),
            server_port,
            mdns_host: REMOTE_MDNS_HOST.to_string(),
            mdns_active: self.is_mdns_active(),
            preferred_ip,
            interfaces,
            pair_code,
            pair_expires_at_ms,
            firewall_allowed: check_windows_firewall_rule(server_port),
            apk_cached: self.local_apk_cache_path().is_file(),
            apk_mirror_url: self.apk_mirror_url(),
            devices: self.list_device_views(),
        }
    }

    fn is_rate_limited(&self, key: &str) -> bool {
        let now = Instant::now();
        let window = Duration::from_secs(PAIR_RATE_LIMIT_WINDOW_SECS);
        if let Some(mut entry) = self.failed_pair_attempts.get_mut(key) {
            entry.retain(|t| now.duration_since(*t) < window);
            return entry.len() >= PAIR_RATE_LIMIT_MAX_FAILS;
        }
        false
    }

    fn record_failed_pair_attempt(&self, key: &str) {
        let now = Instant::now();
        let window = Duration::from_secs(PAIR_RATE_LIMIT_WINDOW_SECS);
        self.failed_pair_attempts
            .entry(key.to_string())
            .and_modify(|v| {
                v.retain(|t| now.duration_since(*t) < window);
                v.push(now);
            })
            .or_insert_with(|| vec![now]);
    }
}

/// Classify whether a LAN adapter is virtual / VPN / Clash TUN / container bridge so physical
/// Wi-Fi & Ethernet adapters always rank first for mobile QR pairing.
pub fn is_virtual_interface(name: &str, description: &str, ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    // Loopback, unspecified, link-local APIPA (169.254.0.0/16)
    if ip.is_loopback() || ip.is_unspecified() || (o[0] == 169 && o[1] == 254) {
        return true;
    }
    // Clash / Mihomo / Surge Fake-IP TUN range (198.18.0.0/15)
    if o[0] == 198 && (o[1] == 18 || o[1] == 19) {
        return true;
    }
    // CGNAT / Tailscale / Headscale (100.64.0.0/10)
    if o[0] == 100 && (64..=127).contains(&o[1]) {
        return true;
    }
    // VirtualBox default host-only subnet (192.168.56.x)
    if o[0] == 192 && o[1] == 168 && o[2] == 56 {
        return true;
    }

    let combined = format!(
        "{} {}",
        name.to_ascii_lowercase(),
        description.to_ascii_lowercase()
    );
    const VIRTUAL_KEYWORDS: &[&str] = &[
        "clash",
        "mihomo",
        "flclash",
        "sing-box",
        "singbox",
        "wintun",
        "wireguard",
        "tailscale",
        "zerotier",
        "radmin",
        "hamachi",
        "openvpn",
        "tap-windows",
        "hyper-v",
        "vethernet",
        "wsl",
        "vmware",
        "virtualbox",
        "vbox",
        "docker",
        "virtual",
        "pseudo",
        "loopback",
        "teredo",
        "isatap",
        "bluetooth",
        "npcap",
        "vpn",
        "tunnel",
        "meta",
    ];
    VIRTUAL_KEYWORDS.iter().any(|kw| combined.contains(kw))
}

fn interface_rank_key(iface: &NetworkInterfaceInfo) -> (u8, u8, u8, String) {
    let ip_tier = if iface.ip.starts_with("192.168.") {
        0
    } else if iface.ip.starts_with("10.") {
        1
    } else if iface.ip.starts_with("172.") {
        2
    } else {
        3
    };
    (
        u8::from(iface.is_virtual),
        u8::from(!iface.has_gateway),
        ip_tier,
        iface.ip.clone(),
    )
}

/// Sort and mark the single best recommended physical LAN adapter.
pub fn rank_lan_interfaces(mut list: Vec<NetworkInterfaceInfo>) -> Vec<NetworkInterfaceInfo> {
    list.sort_by_key(interface_rank_key);
    // Deduplicate identical IPs while keeping highest-ranked entry
    let mut seen = std::collections::HashSet::new();
    list.retain(|i| seen.insert(i.ip.clone()));
    for item in &mut list {
        item.recommended = false;
    }
    if let Some(best) = list.iter_mut().find(|i| !i.is_virtual) {
        best.recommended = true;
    } else if let Some(first) = list.first_mut() {
        first.recommended = true;
    }
    list
}

/// Enumerate active local IPv4 LAN interfaces with physical/virtual classification.
#[cfg(windows)]
pub fn detect_lan_interfaces() -> Vec<NetworkInterfaceInfo> {
    use windows::Win32::Foundation::{ERROR_BUFFER_OVERFLOW, NO_ERROR};
    use windows::Win32::NetworkManagement::IpHelper::{
        GetAdaptersAddresses, GAA_FLAG_INCLUDE_GATEWAYS, IF_TYPE_ETHERNET_CSMACD,
        IF_TYPE_IEEE80211, IP_ADAPTER_ADDRESSES_LH,
    };
    use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;
    use windows::Win32::Networking::WinSock::{AF_INET, SOCKADDR_IN};

    let flags = GAA_FLAG_INCLUDE_GATEWAYS;
    let mut buf_len: u32 = 32 * 1024;
    let mut buf: Vec<u8> = vec![0u8; buf_len as usize];

    for _ in 0..3 {
        let ret = unsafe {
            GetAdaptersAddresses(
                AF_INET.0 as u32,
                flags,
                None,
                Some(buf.as_mut_ptr() as *mut IP_ADAPTER_ADDRESSES_LH),
                &mut buf_len,
            )
        };
        if ret == ERROR_BUFFER_OVERFLOW.0 {
            buf.resize(buf_len as usize, 0u8);
            continue;
        }
        if ret != NO_ERROR.0 {
            return fallback_udp_lan_interfaces();
        }

        let mut out = Vec::new();
        let mut cur = buf.as_ptr() as *const IP_ADAPTER_ADDRESSES_LH;
        while !cur.is_null() {
            let adapter = unsafe { &*cur };
            if adapter.OperStatus == IfOperStatusUp {
                let name = unsafe { adapter.FriendlyName.to_string().unwrap_or_default() };
                let description = unsafe { adapter.Description.to_string().unwrap_or_default() };
                let is_wifi = adapter.IfType == IF_TYPE_IEEE80211;
                let is_physical_type =
                    adapter.IfType == IF_TYPE_IEEE80211 || adapter.IfType == IF_TYPE_ETHERNET_CSMACD;
                let has_gateway = !adapter.FirstGatewayAddress.is_null();

                let mut unicast = adapter.FirstUnicastAddress;
                while !unicast.is_null() {
                    let ua = unsafe { &*unicast };
                    let sa = ua.Address.lpSockaddr;
                    if !sa.is_null() {
                        let family = unsafe { (*sa).sa_family };
                        if family == AF_INET {
                            let sin = unsafe { &*(sa as *const SOCKADDR_IN) };
                            let ip_bytes = unsafe { sin.sin_addr.S_un.S_addr.to_ne_bytes() };
                            let ip = Ipv4Addr::from(ip_bytes);
                            if !ip.is_loopback() && !ip.is_unspecified() {
                                let is_virtual = !is_physical_type
                                    || is_virtual_interface(&name, &description, ip);
                                out.push(NetworkInterfaceInfo {
                                    name: name.clone(),
                                    description: description.clone(),
                                    ip: ip.to_string(),
                                    is_wifi,
                                    has_gateway,
                                    is_virtual,
                                    recommended: false,
                                });
                            }
                        }
                    }
                    unicast = ua.Next;
                }
            }
            cur = adapter.Next;
        }
        if !out.is_empty() {
            return rank_lan_interfaces(out);
        }
        break;
    }
    fallback_udp_lan_interfaces()
}

#[cfg(not(windows))]
pub fn detect_lan_interfaces() -> Vec<NetworkInterfaceInfo> {
    fallback_udp_lan_interfaces()
}

fn fallback_udp_lan_interfaces() -> Vec<NetworkInterfaceInfo> {
    let mut out = Vec::new();
    for probe in ["192.168.1.1:80", "10.0.0.1:80", "223.5.5.5:53"] {
        if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
            if sock.connect(probe).is_ok() {
                if let Ok(local) = sock.local_addr() {
                    if let IpAddr::V4(ip) = local.ip() {
                        if !ip.is_loopback() && !ip.is_unspecified() {
                            let is_virtual = is_virtual_interface("LAN", "", ip);
                            out.push(NetworkInterfaceInfo {
                                name: "局域网默认网卡".to_string(),
                                description: String::new(),
                                ip: ip.to_string(),
                                is_wifi: false,
                                has_gateway: true,
                                is_virtual,
                                recommended: false,
                            });
                        }
                    }
                }
            }
        }
    }
    rank_lan_interfaces(out)
}

/// Check whether Windows Defender Firewall already has our Private-network inbound rule for `port`.
/// Returns `None` on non-Windows platforms.
#[cfg(windows)]
pub fn check_windows_firewall_rule(port: u16) -> Option<bool> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let output = std::process::Command::new("netsh")
        .args([
            "advfirewall",
            "firewall",
            "show",
            "rule",
            &format!("name={FIREWALL_RULE_NAME}"),
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if !output.status.success() {
        return Some(false);
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let port_str = port.to_string();
    Some(text.contains(&port_str))
}

#[cfg(not(windows))]
pub fn check_windows_firewall_rule(_port: u16) -> Option<bool> {
    None
}

/// Encode a PowerShell script into UTF-16LE Base64 for `-EncodedCommand`
/// (eliminates all nested quote / space / locale escaping issues under `Start-Process -Verb RunAs`).
#[cfg(any(windows, test))]
pub(crate) fn encode_ps_utf16le_base64(script: &str) -> String {
    use base64::Engine;
    let utf16_bytes: Vec<u8> = script
        .encode_utf16()
        .flat_map(|unit| unit.to_le_bytes())
        .collect();
    base64::engine::general_purpose::STANDARD.encode(utf16_bytes)
}

/// Request UAC elevation to add Windows Defender Firewall Private-network inbound allow rules
/// for Canto's HTTP/WS server port and UDP LAN discovery port.
#[cfg(windows)]
pub fn repair_windows_firewall_rule(port: u16) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let script = format!(
        "netsh advfirewall firewall delete rule name=\"{FIREWALL_RULE_NAME}\" | Out-Null; \
         netsh advfirewall firewall add rule name=\"{FIREWALL_RULE_NAME}\" dir=in action=allow protocol=TCP localport={port} profile=private | Out-Null; \
         $e1 = $LASTEXITCODE; \
         netsh advfirewall firewall add rule name=\"{FIREWALL_RULE_NAME}\" dir=in action=allow protocol=UDP localport={REMOTE_UDP_DISCOVERY_PORT} profile=private | Out-Null; \
         $e2 = $LASTEXITCODE; \
         if ($e1 -ne 0 -or $e2 -ne 0) {{ exit 1 }} else {{ exit 0 }}"
    );
    let encoded = encode_ps_utf16le_base64(&script);
    let ps_cmd = format!(
        "$p = Start-Process powershell -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand','{encoded}'; \
         if ($null -eq $p) {{ exit 1 }}; \
         exit $p.ExitCode"
    );
    let status = std::process::Command::new("powershell")
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &ps_cmd])
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map_err(|e| format!("无法拉起管理员授权窗口：{e}"))?;
    if !status.success() {
        return Err("防火墙放行被取消或未完成，请在弹出的 UAC 窗口中点击「是」".to_string());
    }
    if check_windows_firewall_rule(port) == Some(true) {
        Ok(format!(
            "已放行 Windows 专用网络防火墙 TCP :{port} 与 UDP :{REMOTE_UDP_DISCOVERY_PORT}"
        ))
    } else {
        Err("已执行放行命令，但未检测到生效规则（可能被第三方安全软件拦截）".to_string())
    }
}

#[cfg(not(windows))]
pub fn repair_windows_firewall_rule(_port: u16) -> Result<String, String> {
    Ok("当前系统无需 Windows 防火墙配置".to_string())
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn random_hex_128() -> String {
    let mut bytes = [0u8; 16];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

fn random_hex_256() -> String {
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

pub(crate) fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn normalize_platform(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "ios" | "iphone" | "ipad" => "ios".to_string(),
        "android" => "android".to_string(),
        "harmony" | "harmonyos" | "openharmony" => "harmony".to_string(),
        "desktop" | "windows" | "macos" => "desktop".to_string(),
        _ => "other".to_string(),
    }
}

fn sanitize_device_name(raw: &str, platform: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(36)
        .collect();
    if !cleaned.is_empty() {
        return cleaned;
    }
    match platform {
        "ios" => "iPhone / iPad".to_string(),
        "android" => "Android 手机".to_string(),
        "harmony" => "鸿蒙手机".to_string(),
        _ => "无线遥控设备".to_string(),
    }
}

fn load_devices_from_disk(path: &Path) -> Vec<PairedRemoteDeviceRecord> {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<PairedRemoteDeviceRecord>>(&raw).unwrap_or_default()
}

fn save_devices_to_disk(path: &Path, list: &[PairedRemoteDeviceRecord]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("json.tmp");
    let json = serde_json::to_string_pretty(list).map_err(std::io::Error::other)?;
    std::fs::write(&tmp, json)?;
    atomic_replace_file(&tmp, path)
}

#[cfg(windows)]
fn atomic_replace_file(src: &Path, dst: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    extern "system" {
        fn MoveFileExW(
            lpExistingFileName: *const u16,
            lpNewFileName: *const u16,
            dwFlags: u32,
        ) -> i32;
    }
    const MOVEFILE_REPLACE_EXISTING: u32 = 0x1;
    const MOVEFILE_WRITE_THROUGH: u32 = 0x8;

    let src_w: Vec<u16> = src.as_os_str().encode_wide().chain(Some(0)).collect();
    let dst_w: Vec<u16> = dst.as_os_str().encode_wide().chain(Some(0)).collect();
    let ok = unsafe {
        MoveFileExW(
            src_w.as_ptr(),
            dst_w.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if ok != 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(not(windows))]
fn atomic_replace_file(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::rename(src, dst)
}
