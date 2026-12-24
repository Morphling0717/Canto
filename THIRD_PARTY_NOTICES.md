# Third-Party Notices & Protocol Reference Ledger

## 1. Project License

**歌匣 · Canto** (`firefly-stage`) is licensed under the **GNU Affero General Public License v3.0 only (`AGPL-3.0-only`)**.
See the root [LICENSE](./LICENSE) file for the full verbatim license text and distribution / Corresponding Source obligations.

---

## 2. Douyin Live Protocol & Connector Clean-Room Implementation Statement

Canto's Douyin live room connector (`crates/firefly-liveroom/src/douyin/` and `apps/desktop/src-tauri/src/douyin_webview.rs`) is an **original clean-room Rust implementation** built on Canto's own zero-dependency Protobuf wire cursor (`crates/firefly-liveroom/src/pb_wire.rs`), `flate2` (Gzip), and native Windows `webview2-com` (`ICoreWebView2` DevTools Protocol passive observation).

- **No copied third-party signing scripts**: Canto explicitly does **NOT** bundle, embed, or execute `a_bogus.js`, `sign.js`, or any reverse-engineered `webmssdk` obfuscated signing assets from external repositories.
- **No copied third-party source files**: All Protobuf wire decoding, combo reconciliation, URL parsing, relay adapters, and JSONL recording/replay code in `crates/firefly-liveroom/src/douyin/` are authored directly for Canto under `AGPL-3.0-only`.
- **Passive read-only observation**: The Douyin connector only observes read-only WebSocket broadcast frames from an authorized live room session; it does not send chat messages, automate replies, scrape multiple rooms in bulk, or bypass platform verification challenges.

---

## 3. Open-Source References & Ecosystem Attributions

The following open-source projects were consulted strictly as architectural references, protocol wire field-number references, or optional external localhost WebSocket relay wire-format compatibility targets:

| Component / Reference | Upstream Repository | License (Checked 2026-12-24) | Copied into Canto? | Purpose & Notes |
| --- | --- | --- | --- | --- |
| **DyHub** | https://github.com/ymstar/dyhub | MIT (root repo; note `third_party/douyin-sign/` is AGPL-3.0 and is **not** used) | **No** | Studied CDP passive WebSocket observation architecture, Webcast Protobuf field numbers (`douyin.proto.ts`), and JSON relay payload schema for `DouyinRelay` compatibility. |
| **Dycast Desktop** | https://github.com/qinant/dycast-desktop | MIT | **No** | Studied Tauri desktop UX, JSONL recording/replay ergonomics, and JSON relay payload schema for `DouyinRelay` compatibility. |
| **skmcj/dycast** | https://github.com/skmcj/dycast | MIT | **No** | Consulted Webcast `PushFrame` / `Response` wire framing and event semantics. |
| **Rust & JavaScript Crates / Packages** | `Cargo.lock` & `apps/desktop/pnpm-lock.yaml` | Permissive / MIT / Apache-2.0 / BSD / MPL-2.0 (see lockfiles) | Via package managers | Standard build/runtime dependencies managed via Cargo and pnpm. Notably uses `webview2-com` (MIT) and `windows` (MIT/Apache-2.0) on Windows. |

---

## 4. Maintenance Policy

Whenever any third-party source file or asset is ever vendored directly into this repository in the future, this ledger **must** be updated in the same commit with:
`Component`, `Upstream URL`, `Exact Commit / Version`, `In-Repo Path`, `SPDX License`, `Original Copyright`, `Modification Summary & Date`, and `Distribution Scope`.
