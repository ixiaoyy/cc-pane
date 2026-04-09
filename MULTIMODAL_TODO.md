# Multimodal Development TODO

## Goal
Build a dedicated multimodal workflow for image + text conversations in the desktop app, separate from the terminal PTY text pipeline.

## Architecture Decisions
- [x] Do not reuse [`write_terminal()`](src-tauri/src/commands/terminal_commands.rs:50) for image messages
- [x] Do not depend on terminal command injection for multimodal interactions
- [x] Use a dedicated multimodal message pipeline alongside the existing terminal pipeline
- [x] Frontend handles image input, preview, and composer state
- [x] Rust/Tauri handles multimodal session orchestration and provider requests
- [x] Provider API is called directly for multimodal requests

## Phase 1: Type System and Data Model
- [x] Create [`web/types/multimodal.ts`](web/types/multimodal.ts) with frontend multimodal types
- [x] Define `MultimodalImageAsset`
- [x] Define `MultimodalMessagePart`
- [x] Define `MultimodalMessage`
- [x] Define `MultimodalSession`
- [x] Define `SendMultimodalMessageRequest`
- [x] Define `SendMultimodalMessageResponse`
- [x] Define session/message status enums
- [x] Create [`src-tauri/src/models/multimodal.rs`](src-tauri/src/models/multimodal.rs)
- [x] Mirror frontend DTOs with Rust serde structs
- [x] Separate IPC DTOs from internal service models

## Phase 2: Frontend Store and State Management
- [x] Create [`web/stores/useMultimodalStore.ts`](web/stores/useMultimodalStore.ts)
- [x] Add `sessionsById` state
- [x] Add `messagesBySessionId` state
- [x] Add `draftBySessionId` state
- [x] Add `assetsBySessionId` state
- [x] Add sending/loading/error state
- [x] Add actions for session creation, draft updates, asset management, and message append

## Phase 3: Frontend Image Intake and Preprocessing
- [ ] Create [`web/services/multimodalImageService.ts`](web/services/multimodalImageService.ts)
- [ ] Support file picker input
- [ ] Support drag-and-drop input
- [ ] Support clipboard paste input
- [ ] Read image metadata: mime type, size, width, height
- [ ] Convert accepted images to base64
- [ ] Compute content hash for deduplication
- [ ] Enforce supported formats: PNG/JPEG/GIF/WebP
- [ ] Enforce max image count per send
- [ ] Enforce max file size and total payload size
- [ ] Add resize/compress pipeline for oversized images
- [ ] Generate preview URLs and cleanup logic

## Phase 4: Frontend Multimodal UI
- [ ] Create [`web/components/multimodal/MultimodalPanel.tsx`](web/components/multimodal/MultimodalPanel.tsx)
- [ ] Create [`web/components/multimodal/MultimodalComposer.tsx`](web/components/multimodal/MultimodalComposer.tsx)
- [ ] Create [`web/components/multimodal/MultimodalMessageList.tsx`](web/components/multimodal/MultimodalMessageList.tsx)
- [ ] Create [`web/components/multimodal/MultimodalAssetChip.tsx`](web/components/multimodal/MultimodalAssetChip.tsx)
- [ ] Create composer text input area
- [ ] Show attached image chips with preview and remove action
- [ ] Show drag-over visual state
- [ ] Show sending/loading/error states
- [ ] Render assistant messages with markdown/code blocks
- [ ] Add copy-code action
- [ ] Reserve actions for write-to-file / send-to-terminal

## Phase 5: Pane Integration
- [ ] Extend pane content types to support multimodal panels
- [ ] Update [`web/components/panes/TabContentRenderer.tsx`](web/components/panes/TabContentRenderer.tsx) to render multimodal tabs
- [ ] Update [`web/stores/usePanesStore.ts`](web/stores/usePanesStore.ts) with actions to open multimodal sessions
- [ ] Bind multimodal session to `projectPath`
- [ ] Optionally bind multimodal session to an existing terminal session

## Phase 6: Frontend Service Layer
- [x] Create [`web/services/multimodalService.ts`](web/services/multimodalService.ts)
- [x] Add `createSession()`
- [x] Add `getSession()`
- [x] Add `listMessages()`
- [x] Add `sendMessage()`
- [x] Add `clearSessionAssets()`
- [x] Add `retryMessage()`
- [x] Normalize Tauri invoke errors
- [x] Add event listener support for streaming or incremental updates if needed

## Phase 7: Tauri Command Layer
- [x] Create [`src-tauri/src/commands/multimodal_commands.rs`](src-tauri/src/commands/multimodal_commands.rs)
- [x] Add `create_multimodal_session`
- [x] Add `send_multimodal_message`
- [x] Add `get_multimodal_session`
- [x] Add `list_multimodal_messages`
- [x] Add `clear_multimodal_assets`
- [x] Validate provider/session/project input
- [x] Map service errors into [`AppError`](src-tauri/src/commands/terminal_commands.rs:5)
- [x] Register commands in [`src-tauri/src/lib.rs`](src-tauri/src/lib.rs)

## Phase 8: Rust Multimodal Service
- [x] Create [`src-tauri/src/services/multimodal_service.rs`](src-tauri/src/services/multimodal_service.rs)
- [x] Manage multimodal sessions in memory
- [x] Manage message history per session
- [x] Manage image assets and refs per session
- [ ] Manage send concurrency per session
- [ ] Provide lifecycle cleanup for inactive sessions/assets
- [x] Dispatch result updates back to frontend

## Phase 9: Provider Request Layer
- [x] Create [`src-tauri/src/services/openai_multimodal_service.rs`](src-tauri/src/services/openai_multimodal_service.rs)
- [x] Read provider configuration from existing provider system
- [x] Support OpenAI-compatible base URL and API key
- [x] Build multimodal request payloads with text + image parts
- [x] Add model selection support
- [x] Add timeout and retry policy
- [x] Support non-streaming response first
- [x] Evaluate streaming support after base flow is stable

## Phase 10: Context and Asset Reuse
- [ ] Add asset ID generation and session-scoped refs
- [ ] Reuse previously uploaded/attached image assets by hash
- [ ] Track whether prior images stay active in conversation context
- [ ] Prevent blind re-sending of every image on every turn
- [ ] Add UI affordance for keeping/removing image context

## Phase 11: Result Parsing and Output Routing
- [ ] Parse assistant text output
- [ ] Extract fenced code blocks with language labels
- [ ] Normalize markdown rendering for frontend display
- [ ] Add optional route to print summary into linked terminal session
- [ ] Add optional route to open generated code in editor tabs
- [ ] Reserve patch/diff output structure for future iterations

## Phase 12: Error Handling and Limits
- [ ] Add unsupported-image-type errors
- [ ] Add image-too-large errors
- [ ] Add total-payload-too-large errors
- [ ] Add missing-provider-config errors
- [ ] Add missing-API-key errors
- [ ] Add upstream-timeout errors
- [ ] Add upstream-network-failure errors
- [ ] Add response-parse-failure errors
- [ ] Add retry action for failed sends

## Phase 13: Testing
- [ ] Add frontend tests for image preprocessing helpers
- [ ] Add frontend tests for store state transitions
- [ ] Add frontend tests for composer interactions
- [ ] Add frontend tests for drag/drop/paste flows
- [ ] Add Rust unit tests for multimodal DTO conversion
- [ ] Add Rust unit tests for request payload building
- [ ] Add Rust unit tests for asset limit enforcement
- [ ] Add Rust unit tests for session lifecycle cleanup
- [ ] Add integration test for image + text send flow

## Suggested Build Order
1. [`web/types/multimodal.ts`](web/types/multimodal.ts)
2. [`src-tauri/src/models/multimodal.rs`](src-tauri/src/models/multimodal.rs)
3. [`web/stores/useMultimodalStore.ts`](web/stores/useMultimodalStore.ts)
4. [`web/services/multimodalImageService.ts`](web/services/multimodalImageService.ts)
5. [`src-tauri/src/services/openai_multimodal_service.rs`](src-tauri/src/services/openai_multimodal_service.rs)
6. [`src-tauri/src/services/multimodal_service.rs`](src-tauri/src/services/multimodal_service.rs)
7. [`src-tauri/src/commands/multimodal_commands.rs`](src-tauri/src/commands/multimodal_commands.rs)
8. [`web/services/multimodalService.ts`](web/services/multimodalService.ts)
9. [`web/components/multimodal/MultimodalPanel.tsx`](web/components/multimodal/MultimodalPanel.tsx)
10. pane integration in [`web/components/panes/TabContentRenderer.tsx`](web/components/panes/TabContentRenderer.tsx) and [`web/stores/usePanesStore.ts`](web/stores/usePanesStore.ts)

## Execution Gate
- [ ] Wait for explicit execution instruction: `ENTER EXECUTE MODE`
