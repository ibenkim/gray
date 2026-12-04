import { z } from 'zod'

export const SCHEMA_VERSION = 1 as const

/**
 * Telemetry event versions. v2: `elapsedMs` comes from main's monotonic clock (session-relative,
 * immune to wall-clock changes); `timestamp` is wall time for display only. v1 (legacy): `elapsedMs`
 * was derived from Date.now, so its durations and order are unverified. Only v2 is written.
 */
export const EVENT_SCHEMA_VERSION = 2 as const
export const LEGACY_EVENT_SCHEMA_VERSION = 1 as const

export const TelemetryEventTypeSchema = z.enum([
  'session_started',
  'session_stopped',
  /** Pause and resume boundaries: the gap between them is on the timeline, not user waiting. */
  'session_paused',
  'session_resumed',
  /**
   * The narration audio began (main receipt of the renderer's recorder start). Its elapsedMs is
   * the audio's session offset, uncertain by that IPC hop; narration ends at the first pause.
   */
  'narration_started',
  'navigation',
  'app_switch',
  'window_switch',
  'click',
  'scroll',
  'text_input',
  /**
   * Input into a secure field (password role/subrole or global secure input). Target only:
   * never a value, length, hash or key count.
   */
  'credential_entered',
  'field_completed',
  'selection_changed',
  'form_submitted',
  'keyboard_shortcut',
  /** Bare special key (Enter/Esc/Tab/arrows) when no typing buffer absorbed it. */
  'key_pressed',
  'error',
  'screen_changed',
  'state_change',
  'focus_changed',
  'clipboard_changed',
  'paste_detected',
  'element_activated',
  'keyframe_captured',
  'file_dialog',
  'download',
  'narration_span',
  'marker',
  /**
   * A capture source is unavailable for this recording (e.g. keyboard input is not observed):
   * declared once, instead of claiming system-wide shortcuts as a fallback.
   */
  'capture_capability'
])

export type TelemetryEventType = z.infer<typeof TelemetryEventTypeSchema>

export const ViewportSchema = z.object({
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative()
})

/**
 * Display the event belongs to. `binding: 'event_point'` = the display containing the event's
 * global point (id/origin/logical size in points, `scale` = pixels per point); `'primary'` = no
 * point, the primary display. Legacy events have no binding and no display guarantee.
 */
export const DisplayInfoSchema = z
  .object({
    scale: z.number().positive(),
    width: z.number().int().nonnegative(),
    height: z.number().int().nonnegative(),
    id: z.number().int().optional(),
    /** Origin in global points (top-left of the primary display); negative left/above it. */
    x: z.number().int().optional(),
    y: z.number().int().optional(),
    binding: z.enum(['event_point', 'primary']).optional()
  })
  .strict()

export type DisplayInfo = z.infer<typeof DisplayInfoSchema>

export const WindowBoundsSchema = z
  .object({
    x: z.number().int(),
    y: z.number().int(),
    width: z.number().int().nonnegative(),
    height: z.number().int().nonnegative()
  })
  .strict()

export type WindowBounds = z.infer<typeof WindowBoundsSchema>

/** How the target was resolved — ax preferred; visual/ocr deferred. */
export const TargetTierSchema = z.enum(['ax', 'coords', 'none', 'visual'])
export type TargetTier = z.infer<typeof TargetTierSchema>

export const ListContextSchema = z
  .object({
    rowIndex: z.number().int().nonnegative().optional(),
    siblingCount: z.number().int().nonnegative().optional(),
    precedingNonEmpty: z.number().int().nonnegative().optional(),
    columnHeader: z.string().max(80).optional(),
    containerRole: z.string().max(64).optional(),
    containerLabel: z.string().max(120).optional()
  })
  .strict()

export type ListContext = z.infer<typeof ListContextSchema>

export const TelemetryTargetSchema = z
  .object({
    role: z.string().max(64).optional(),
    tagName: z.string().max(64).optional(),
    accessibleLabel: z.string().max(120).optional(),
    visibleLabel: z.string().max(80).optional(),
    analyticsId: z.string().max(120).optional(),
    /** AXIdentifier when available. */
    identifier: z.string().max(120).optional(),
    fieldType: z.string().max(64).optional(),
    formLabel: z.string().max(120).optional(),
    appName: z.string().max(120).optional(),
    appBundleId: z.string().max(200).optional(),
    enabled: z.boolean().optional(),
    tier: TargetTierSchema.optional(),
    listContext: ListContextSchema.optional()
  })
  .strict()

export type TelemetryTarget = z.infer<typeof TelemetryTargetSchema>

export const ValueCategorySchema = z.enum([
  'empty',
  'text',
  'email',
  'phone',
  'url',
  'number',
  'date',
  'selection',
  'boolean',
  'sensitive',
  'redacted',
  'unknown'
])

export type ValueCategory = z.infer<typeof ValueCategorySchema>

export const FieldDataSchema = z
  .object({
    label: z.string().max(120).optional(),
    fieldType: z.string().max(64).optional(),
    completed: z.boolean().optional(),
    valueCategory: ValueCategorySchema.optional(),
    valueLength: z.number().int().nonnegative().optional(),
    /** Only present when the field is on the explicit allowlist. */
    sanitizedValue: z.string().max(200).optional()
  })
  .strict()

export const ClipboardContentTypeSchema = z.enum(['url', 'text', 'image', 'file', 'other'])
export type ClipboardContentType = z.infer<typeof ClipboardContentTypeSchema>

/**
 * Clipboard metadata. Plaintext may be stored under a size threshold after
 * redaction; sensitive content never persists a value.
 */
export const ClipboardDataSchema = z
  .object({
    contentType: ClipboardContentTypeSchema,
    urlScheme: z.enum(['http', 'https']).optional(),
    urlHost: z.string().max(200).optional(),
    urlPath: z.string().max(200).optional(),
    /** Sanitized query kept for address extraction (tracking params stripped). */
    urlQuery: z.string().max(300).optional(),
    urlFragment: z.string().max(100).optional(),
    charCount: z.number().int().nonnegative().optional(),
    contentHash: z.string().max(64),
    /** Redacted plaintext under size threshold; absent for sensitive/oversized. */
    text: z.string().max(500).optional(),
    /** Links copy → paste as one transfer. */
    pairId: z.string().max(80).optional()
  })
  .strict()

export type ClipboardData = z.infer<typeof ClipboardDataSchema>

export const ClickModifiersSchema = z
  .object({
    cmd: z.boolean().optional(),
    opt: z.boolean().optional(),
    ctrl: z.boolean().optional(),
    shift: z.boolean().optional()
  })
  .strict()

export type ClickModifiers = z.infer<typeof ClickModifiersSchema>

export const ElementNormSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1)
  })
  .strict()

export type ElementNorm = z.infer<typeof ElementNormSchema>

export const StateChangeKindSchema = z.enum([
  'spinner_gone',
  'table_rendered',
  'row_count_changed',
  'toast_appeared',
  'dialog_appeared',
  'dialog_dismissed',
  'loading_started',
  'loading_finished',
  'title_changed',
  'url_changed',
  'other'
])
export type StateChangeKind = z.infer<typeof StateChangeKindSchema>

export const NarrationMarkerSchema = z.enum([
  'decision_point',
  'optional',
  'skip_this',
  'check_here'
])
export type NarrationMarker = z.infer<typeof NarrationMarkerSchema>

export const ElementBoundsSchema = z
  .object({
    x: z.number().int(),
    y: z.number().int(),
    width: z.number().int().nonnegative(),
    height: z.number().int().nonnegative()
  })
  .strict()

export type ElementBounds = z.infer<typeof ElementBoundsSchema>

export const TargetResolutionSchema = z.enum(['ax', 'coords', 'none'])
export type TargetResolution = z.infer<typeof TargetResolutionSchema>

export const SemanticOpSchema = z.enum([
  'copy',
  'paste',
  'save',
  'submit',
  'undo',
  'redo',
  'select_all',
  'cut',
  // M8-C: named Cmd commands carried through from the observed chord.
  'save_as',
  'find',
  'print',
  'new',
  'new_tab',
  'reopen_tab',
  'close',
  'quit',
  'line_start',
  'line_end',
  'document_start',
  'document_end',
  'other'
])
export type SemanticOp = z.infer<typeof SemanticOpSchema>

export const ScreenAfterDeltaSchema = z
  .object({
    appName: z.string().max(120).optional(),
    documentTitle: z.string().max(200).optional(),
    urlHost: z.string().max(200).optional(),
    /** Attached from a following state_change event. */
    stateChangeKind: StateChangeKindSchema.optional(),
    stateChangeDetail: z.string().max(200).optional()
  })
  .strict()

export type ScreenAfterDelta = z.infer<typeof ScreenAfterDeltaSchema>

export const ScreenStateRefSchema = z
  .object({
    id: z.string().max(80),
    appName: z.string().max(120).optional(),
    documentTitle: z.string().max(200).optional(),
    urlHost: z.string().max(200).optional()
  })
  .strict()

export type ScreenStateRef = z.infer<typeof ScreenStateRefSchema>

export const ActivitySegmentKindSchema = z.enum([
  'navigation',
  'interaction',
  'data_transfer',
  'waiting',
  'review'
])
export type ActivitySegmentKind = z.infer<typeof ActivitySegmentKindSchema>

export const ActivitySegmentSchema = z
  .object({
    id: z.string().min(1).max(80),
    index: z.number().int().nonnegative(),
    kind: ActivitySegmentKindSchema,
    appName: z.string().max(120).optional(),
    documentTitle: z.string().max(200).optional(),
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().nonnegative(),
    actionOrders: z.array(z.number().int().positive()).min(1)
  })
  .strict()

export type ActivitySegment = z.infer<typeof ActivitySegmentSchema>

export const SegmentCandidateSchema = z
  .object({
    afterOrder: z.number().int().positive(),
    beforeOrder: z.number().int().positive(),
    gapMs: z.number().int().nonnegative()
  })
  .strict()

export type SegmentCandidate = z.infer<typeof SegmentCandidateSchema>

/**
 * M10 screenshot artifact contract: what a frame is evidence for and how its request settled.
 * `pre` only ever references a frame captured before the action (with its age); `post` is
 * acquired after a settle deadline; `crop` is cut from that same stored post frame. Every
 * action request settles with a status; anything but `stored`/`dedup` carries no path.
 */
export const ArtifactRefSchema = z
  .object({
    /** The action event this frame is evidence for; absent for background frames. */
    actionEventId: z.string().max(80).optional(),
    phase: z.enum(['pre', 'post', 'crop', 'background']),
    status: z.enum(['stored', 'dedup', 'busy', 'throttled', 'denied', 'error', 'unavailable']),
    reason: z.string().max(80).optional(),
    relativePath: z.string().max(300).optional(),
    /**
     * Session-relative monotonic ms: the frame was requested at `requestedAtMs` and its pixels
     * were acquired no later than `capturedAtMs` (the provider's completion).
     */
    requestedAtMs: z.number().int().nonnegative().optional(),
    capturedAtMs: z.number().int().nonnegative().optional(),
    /** pre: at least this long before the action the referenced frame was complete. */
    ageMs: z.number().int().nonnegative().optional(),
    /** Declared by the provider; only `masked` frames are retained. */
    redaction: z.enum(['masked']).optional(),
    display: DisplayInfoSchema.optional(),
    /** crop: the stored frame it was cut from, and the rect (global points) cut. */
    sourcePath: z.string().max(300).optional(),
    cropRect: ElementBoundsSchema.optional()
  })
  .strict()

export type ArtifactRef = z.infer<typeof ArtifactRefSchema>

export const TelemetryEventDataSchema = z
  .object({
    appName: z.string().max(120).optional(),
    appBundleId: z.string().max(200).optional(),
    /** Process id of the frontmost app (for disambiguation). */
    pid: z.number().int().positive().optional(),
    windowTitle: z.string().max(200).optional(),
    windowBounds: WindowBoundsSchema.optional(),
    display: DisplayInfoSchema.optional(),
    urlScheme: z.enum(['http', 'https']).optional(),
    urlHost: z.string().max(200).optional(),
    urlPath: z.string().max(200).optional(),
    /** Sanitized query string (tracking + credentials stripped). */
    urlQuery: z.string().max(300).optional(),
    urlFragment: z.string().max(100).optional(),
    /** False for redirects / automatic navigations. */
    userInitiated: z.boolean().optional(),
    shortcut: z.string().max(64).optional(),
    message: z.string().max(300).optional(),
    field: FieldDataSchema.optional(),
    selectionLabel: z.string().max(120).optional(),
    formLabel: z.string().max(120).optional(),
    headings: z.array(z.string().max(80)).max(12).optional(),
    buttons: z.array(z.string().max(80)).max(20).optional(),
    dialogs: z.array(z.string().max(80)).max(8).optional(),
    loading: z.boolean().optional(),
    errorState: z.string().max(200).optional(),
    successMessage: z.string().max(200).optional(),
    idleGapMs: z.number().int().nonnegative().optional(),
    ignored: z.boolean().optional(),
    documentTitle: z.string().max(200).optional(),
    elementRole: z.string().max(64).optional(),
    elementSubrole: z.string().max(64).optional(),
    elementLabel: z.string().max(120).optional(),
    elementIdentifier: z.string().max(120).optional(),
    elementEnabled: z.boolean().optional(),
    elementPath: z.array(z.string().max(80)).max(8).optional(),
    selectedLabels: z.array(z.string().max(120)).max(5).optional(),
    listContext: ListContextSchema.optional(),
    targetTier: TargetTierSchema.optional(),
    clipboard: ClipboardDataSchema.optional(),
    charCountDelta: z.number().int().optional(),
    matchedClipboardHash: z.string().max(64).optional(),
    /** Links a paste_detected to its clipboard_changed. */
    clipboardPairId: z.string().max(80).optional(),
    inferred: z.boolean().optional(),
    verified: z.boolean().optional(),
    /** Relative path only — never base64, never absolute. */
    keyframePath: z.string().max(300).optional(),
    preShotPath: z.string().max(300).optional(),
    postShotPath: z.string().max(300).optional(),
    targetCropPath: z.string().max(300).optional(),
    /** keyframe_captured (M10): the frame's action link, phase, settle status and metadata. */
    artifact: ArtifactRefSchema.optional(),
    /**
     * Text the user typed, after redaction. Absent when the target was a
     * password/secure field or the text redacted down to nothing.
     */
    typedText: z.string().max(500).optional(),
    /** True when redaction removed part of the typed text. */
    typedTextRedacted: z.boolean().optional(),
    /**
     * exact: the field's committed value, read back after the entry, equals typedText.
     * uncertain: not confirmed (IME, caret, selection, autocomplete, prior field content,
     * truncation or no readable value) — intent evidence only, never an executable literal.
     */
    textQuality: z.enum(['exact', 'uncertain']).optional(),
    /** How typedText was reconstructed; absent when unknown or mixed (and on legacy rows). */
    textSource: z.enum(['keys', 'ax_value_delta']).optional(),
    /** Legacy (pre-M8) only: never written now and stripped on every read and export. */
    keyCount: z.number().int().nonnegative().optional(),
    /** Key that ended the entry, e.g. "Return" or "Tab". */
    submitKey: z.string().max(24).optional(),
    /** Named command of an observed chord (only for well-known, app-independent chords). */
    command: z
      .enum([
        'copy', 'cut', 'paste', 'undo', 'redo', 'select_all', 'save', 'save_as', 'find', 'print',
        'new', 'new_tab', 'reopen_tab', 'close', 'quit',
        'line_start', 'line_end', 'document_start', 'document_end'
      ])
      .optional(),
    /** An observed Cmd/Ctrl+C or +X: which one produced this clipboard change. */
    clipboardAction: z.enum(['copy', 'cut']).optional(),
    /** capture_capability: which source, and whether it is available. */
    capability: z.enum(['keyboard']).optional(),
    available: z.boolean().optional(),
    clickButton: z.enum(['left', 'right', 'middle']).optional(),
    clickCount: z.number().int().positive().max(10).optional(),
    clickModifiers: ClickModifiersSchema.optional(),
    /**
     * Which source observed the press: `monitor` (NSEvent: count and modifiers observed; absent
     * clickModifiers = none held) or `poll` (button-state edge: count and modifiers unknown).
     */
    pointerSource: z.enum(['monitor', 'poll']).optional(),
    /** Title of the AXWindow containing the hit-tested click target (not the sampled context). */
    targetWindowTitle: z.string().max(300).optional(),
    /** clickX/clickY space: `global_points` = logical points, top-left of the primary display. */
    coordinateSpace: z.enum(['global_points']).optional(),
    /** Screen coordinates of a click (top-left origin), when observed. */
    clickX: z.number().int().optional(),
    clickY: z.number().int().optional(),
    /** Window-relative click coordinates. */
    clickWindowX: z.number().int().optional(),
    clickWindowY: z.number().int().optional(),
    /** Position inside the target bbox, 0–1 on each axis. */
    elementNorm: ElementNormSchema.optional(),
    /** Accessibility frame of the target element (top-left origin), when observed. */
    elementBounds: ElementBoundsSchema.optional(),
    /** Scroll payload. */
    scrollAxis: z.enum(['vertical', 'horizontal']).optional(),
    scrollDelta: z.number().optional(),
    scrollContainerRole: z.string().max(64).optional(),
    scrollContainerLabel: z.string().max(120).optional(),
    scrollPositionBefore: z.number().optional(),
    scrollPositionAfter: z.number().optional(),
    /** Structured state-change description. */
    stateChangeKind: StateChangeKindSchema.optional(),
    stateChangeElement: z.string().max(120).optional(),
    stateChangeDetail: z.string().max(200).optional(),
    /** File dialog / download. */
    filePath: z.string().max(400).optional(),
    fileName: z.string().max(200).optional(),
    fileExtension: z.string().max(32).optional(),
    fileDialogKind: z.enum(['open', 'save']).optional(),
    downloadSourceUrl: z.string().max(500).optional(),
    /** Narration / markers. */
    narrationText: z.string().max(800).optional(),
    narrationStartMs: z.number().int().nonnegative().optional(),
    narrationEndMs: z.number().int().nonnegative().optional(),
    marker: NarrationMarkerSchema.optional()
  })
  .strict()

export type TelemetryEventData = z.infer<typeof TelemetryEventDataSchema>

export const TelemetryEventSchema = z
  .object({
    schemaVersion: z.union([z.literal(LEGACY_EVENT_SCHEMA_VERSION), z.literal(EVENT_SCHEMA_VERSION)]),
    eventId: z.string().min(1).max(80),
    sessionId: z.string().min(1).max(80),
    sequence: z.number().int().nonnegative(),
    timestamp: z.string().datetime(),
    elapsedMs: z.number().int().nonnegative(),
    /** Start of a buffered span (first key of a typing entry); elapsedMs is its last input. */
    startElapsedMs: z.number().int().nonnegative().optional(),
    type: TelemetryEventTypeSchema,
    page: z.string().max(200).optional(),
    route: z.string().max(300).optional(),
    viewport: ViewportSchema.optional(),
    target: TelemetryTargetSchema.optional(),
    data: TelemetryEventDataSchema.optional(),
    screenStateId: z.string().max(80).optional()
  })
  .strict()

export type TelemetryEvent = z.infer<typeof TelemetryEventSchema>

/** True only for events whose elapsedMs came from the monotonic clock (never upgrades v1). */
export function eventTimingVerified(event: Pick<TelemetryEvent, 'schemaVersion'>): boolean {
  return event.schemaVersion === EVENT_SCHEMA_VERSION
}

/** Session timing: `monotonic` only when every event is v2. */
export type SessionTiming = 'monotonic' | 'legacy_unverified'
export function sessionTiming(events: Array<Pick<TelemetryEvent, 'schemaVersion'>>): SessionTiming {
  return events.every(eventTimingVerified) ? 'monotonic' : 'legacy_unverified'
}

export const CaptureStatusSchema = z.enum(['recording', 'stopped', 'failed'])
export type CaptureStatus = z.infer<typeof CaptureStatusSchema>

export const ProcessingStatusSchema = z.enum([
  'not_started',
  'polishing',
  'summarizing',
  'complete',
  'failed'
])
export type ProcessingStatus = z.infer<typeof ProcessingStatusSchema>

/** Safe machine codes only — never raw OpenAI / credential text. */
export const ProcessingErrorCodeSchema = z.enum([
  'OPENAI_API_KEY_MISSING',
  'OPENAI_AUTHENTICATION_FAILED',
  'OPENAI_REQUEST_FAILED',
  'OPENAI_INVALID_OUTPUT',
  'OPENAI_UNKNOWN_EVIDENCE',
  'POLISH_FAILED',
  'WORKFLOW_EMPTY_ACTIONS',
  'WORKFLOW_ALREADY_RUNNING',
  'SESSION_NOT_READY',
  'AUTOMATION_COMPILE_FAILED',
  'AUTOMATION_SCRIPT_MISSING',
  'AUTOMATION_ACCESSIBILITY_DENIED',
  /** A validated interpretation was received but could not be written locally. */
  'RESULT_SAVE_FAILED'
])
export type ProcessingErrorCode = z.infer<typeof ProcessingErrorCodeSchema>

/**
 * Delivery state v1 (M1-HF): local save → review/approval → interpretation request.
 * Optional on meta; its absence means a legacy session whose completeness is unverified.
 * Holds safe codes/counts only — never captured content, paths or credentials.
 */
/** `legacy_unverified`: pre-manifest session reviewed as available evidence; never "complete". */
export const SaveStateSchema = z.enum([
  'recording',
  'saving',
  'complete',
  'incomplete',
  'legacy_unverified'
])
/** Bound on remembered undeletable frames (the per-session frame request cap). */
export const MAX_UNDELETED = 120

export const SaveErrorCodeSchema = z.enum([
  'EVENTS_NOT_PERSISTED',
  'EVENTS_REJECTED',
  'EVENTS_DROPPED',
  /** Saved event lines that cannot be read back (e.g. a torn final line after a crash). */
  'EVENTS_INVALID',
  'ARTIFACT_FAILED',
  'AUDIO_INCOMPLETE',
  'MANIFEST_WRITE_FAILED',
  'STOP_FAILED',
  'INTERRUPTED',
  'METADATA_INVALID',
  'START_FAILED',
  'SOURCE_TEARDOWN_FAILED'
])
export type SaveErrorCode = z.infer<typeof SaveErrorCodeSchema>

/** Why capture ended (M2): the user's Stop or a main-owned barrier. Additive, optional. */
export const StopReasonSchema = z.enum([
  'user',
  'hide',
  'logout',
  'owner_lost',
  'permission_revoked',
  'quit'
])
export type StopReason = z.infer<typeof StopReasonSchema>

export const ReviewStateSchema = z.enum([
  'pending',
  'prepared',
  'approved',
  'cancelled',
  'unavailable'
])
export const ReviewErrorCodeSchema = z.enum([
  'POLISH_FAILED',
  'PREPARE_TOO_LARGE',
  'WORKFLOW_EMPTY_ACTIONS',
  'NOT_SAVED',
  'LOCAL_FILES_INVALID',
  'REVIEW_STALE'
])
export type ReviewErrorCode = z.infer<typeof ReviewErrorCodeSchema>

export const InterpretationStateSchema = z.enum([
  'not_started',
  'sending',
  'complete',
  'failed',
  'interrupted_unknown'
])
export const InterpretationStageSchema = z.enum(['classify', 'extract', 'single'])

/** Observed provider receipt for one acknowledged stage request (ids only if returned). */
export const StageReceiptSchema = z
  .object({
    stage: InterpretationStageSchema,
    attemptId: z.string().max(80),
    responseId: z.string().max(120).optional(),
    requestId: z.string().max(120).optional(),
    at: z.string().datetime()
  })
  .strict()
export type StageReceipt = z.infer<typeof StageReceiptSchema>

export const ApprovalReceiptSchema = z
  .object({
    revision: z.number().int().positive(),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    principal: z.string().min(1).max(200),
    approvedAt: z.string().datetime(),
    purpose: z.literal('interpretation_text'),
    provider: z.literal('openai'),
    model: z.string().max(80),
    promptVersion: z.string().max(40),
    policyVersion: z.string().max(40),
    /** Approved as available evidence from a legacy save with unverified completeness. */
    legacyUnverified: z.boolean()
  })
  .strict()
export type ApprovalReceipt = z.infer<typeof ApprovalReceiptSchema>

export const SessionDeliverySchema = z
  .object({
    version: z.literal(1),
    save: z
      .object({
        state: SaveStateSchema,
        errorCode: SaveErrorCodeSchema.optional(),
        stopReason: StopReasonSchema.optional(),
        finalSequence: z.number().int().nonnegative().optional(),
        storedEvents: z.number().int().nonnegative().optional(),
        pendingEvents: z.number().int().nonnegative().optional(),
        /** Which events were pending, so a later retry can prove each one was accounted for. */
        pendingEventIds: z.array(z.string()).optional(),
        rejectedEvents: z.number().int().nonnegative().optional(),
        droppedEvents: z.number().int().nonnegative().optional(),
        filteredEvents: z.number().int().nonnegative().optional(),
        artifacts: z
          .object({
            saved: z.number().int().nonnegative(),
            missing: z.number().int().nonnegative(),
            failed: z.number().int().nonnegative(),
            skipped: z.number().int().nonnegative(),
            /**
             * M10: frames the session must not keep whose deletion failed (counted in `failed`).
             * Kept until a Save retry deletes them; while any remain the save can be retried.
             */
            undeleted: z.array(z.string().max(300)).max(MAX_UNDELETED).optional()
          })
          .strict()
          .optional(),
        audio: z
          .object({
            state: z.enum(['none', 'complete', 'incomplete']),
            chunks: z.number().int().nonnegative().optional(),
            bytes: z.number().int().nonnegative().optional()
          })
          .strict()
          .optional(),
        completedAt: z.string().datetime().optional()
      })
      .strict(),
    review: z
      .object({
        state: ReviewStateSchema,
        errorCode: ReviewErrorCodeSchema.optional(),
        revision: z.number().int().positive().optional(),
        digest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
        approval: ApprovalReceiptSchema.optional()
      })
      .strict(),
    interpretation: z
      .object({
        state: InterpretationStateSchema,
        errorCode: ProcessingErrorCodeSchema.optional(),
        stage: InterpretationStageSchema.optional(),
        attempt: z.number().int().nonnegative().optional(),
        attemptId: z.string().max(80).optional(),
        revision: z.number().int().positive().optional(),
        digest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
        /** Stable local draft id for this session's interpretation result. */
        workflowId: z.string().max(80).optional(),
        partial: z.boolean().optional(),
        receipts: z.array(StageReceiptSchema).max(6).optional(),
        completedAt: z.string().datetime().optional()
      })
      .strict()
  })
  .strict()
export type SessionDelivery = z.infer<typeof SessionDeliverySchema>

export function initialDelivery(): SessionDelivery {
  return {
    version: 1,
    save: { state: 'recording' },
    review: { state: 'pending' },
    interpretation: { state: 'not_started' }
  }
}

/**
 * M3-A: what a session can claim about screenshots. `disabled_privacy` is stamped only by the
 * trusted disabled provider at session creation; anything absent or unrecognized is `unknown`.
 * There is deliberately no "available"/"redacted" claim.
 */
export const ScreenshotCaptureStatusSchema = z.enum(['disabled_privacy', 'unknown'])
export type ScreenshotCaptureStatus = z.infer<typeof ScreenshotCaptureStatusSchema>

export const TelemetrySessionMetaSchema = z
  .object({
    sessionId: z.string().min(1).max(80),
    ownerEmail: z.string().email().optional(),
    startedAt: z.string().datetime(),
    stoppedAt: z.string().datetime().optional(),
    captureStatus: CaptureStatusSchema,
    processingStatus: ProcessingStatusSchema,
    processingErrorCode: ProcessingErrorCodeSchema.optional(),
    schemaVersion: z.literal(SCHEMA_VERSION),
    recordMode: z.enum(['one-app', 'full-screen']).optional(),
    selectedAppId: z.string().max(80).optional(),
    /** "Select apps" is multi-select; `selectedAppId` stays the first for older readers. */
    selectedAppIds: z.array(z.string().max(80)).max(32).optional(),
    delivery: SessionDeliverySchema.optional(),
    screenshotCapture: ScreenshotCaptureStatusSchema.optional(),
    /**
     * Legacy single status kept optional for older meta files.
     * Prefer captureStatus + processingStatus.
     */
    status: z.enum(['recording', 'stopped', 'processing', 'ready', 'failed']).optional(),
    /** @deprecated Never write raw vendor errors here. */
    error: z.string().max(400).optional()
  })
  .strict()

export type TelemetrySessionMeta = z.infer<typeof TelemetrySessionMetaSchema>

/**
 * Normalize legacy `{ status }` meta into captureStatus + processingStatus.
 * Strips unsafe `error` strings that may contain API-key material.
 */
export function normalizeSessionMeta(raw: unknown): TelemetrySessionMeta | null {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Record<string, unknown>

  let captureStatus = data.captureStatus as CaptureStatus | undefined
  let processingStatus = data.processingStatus as ProcessingStatus | undefined
  const legacy = data.status as string | undefined

  if (!captureStatus || !processingStatus) {
    switch (legacy) {
      case 'recording':
        captureStatus = 'recording'
        processingStatus = 'not_started'
        break
      case 'stopped':
        captureStatus = 'stopped'
        processingStatus = 'not_started'
        break
      case 'processing':
        captureStatus = 'stopped'
        processingStatus = 'summarizing'
        break
      case 'ready':
        captureStatus = 'stopped'
        processingStatus = 'complete'
        break
      case 'failed':
        captureStatus = 'stopped'
        processingStatus = 'failed'
        break
      default:
        captureStatus = captureStatus ?? 'stopped'
        processingStatus = processingStatus ?? 'not_started'
    }
  }

  const processingErrorCode =
    typeof data.processingErrorCode === 'string' &&
    ProcessingErrorCodeSchema.safeParse(data.processingErrorCode).success
      ? (data.processingErrorCode as ProcessingErrorCode)
      : legacy === 'failed'
        ? 'OPENAI_REQUEST_FAILED'
        : undefined

  // New-format delivery state must survive normalization. A present-but-invalid object is
  // never downgraded to "legacy": it becomes an incomplete save that cannot be submitted.
  let delivery: SessionDelivery | undefined
  if (data.delivery !== undefined) {
    const parsedDelivery = SessionDeliverySchema.safeParse(data.delivery)
    delivery = parsedDelivery.success
      ? parsedDelivery.data
      : {
          ...initialDelivery(),
          save: { state: 'incomplete', errorCode: 'METADATA_INVALID' }
        }
  }

  const candidate = {
    sessionId: data.sessionId,
    ownerEmail: data.ownerEmail,
    startedAt: data.startedAt,
    stoppedAt: data.stoppedAt,
    captureStatus,
    processingStatus,
    processingErrorCode,
    schemaVersion: SCHEMA_VERSION,
    recordMode: data.recordMode,
    selectedAppId: data.selectedAppId,
    // A malformed list is dropped (the single selectedAppId still reads); it never hides the recording.
    ...(Array.isArray(data.selectedAppIds) &&
    z.array(z.string().max(80)).max(32).safeParse(data.selectedAppIds).success
      ? { selectedAppIds: data.selectedAppIds as string[] }
      : {}),
    ...(delivery ? { delivery } : {}),
    // Absent stays absent (read as unknown); a malformed value never becomes a claim and
    // never hides the recording.
    ...(data.screenshotCapture !== undefined
      ? {
          screenshotCapture: ScreenshotCaptureStatusSchema.safeParse(data.screenshotCapture).success
            ? (data.screenshotCapture as ScreenshotCaptureStatus)
            : 'unknown'
        }
      : {})
    // intentionally omit legacy error / status from persisted shape
  }

  const parsed = TelemetrySessionMetaSchema.safeParse(candidate)
  return parsed.success ? parsed.data : null
}

export const PolishedActionSchema = z
  .object({
    order: z.number().int().positive(),
    text: z.string().min(1).max(300),
    category: z.enum([
      'navigation',
      'interaction',
      'input',
      'submission',
      'shortcut',
      'error',
      'recovery',
      'idle',
      'session',
      'clipboard'
    ]),
    timestamp: z.string().datetime(),
    /**
     * Session-relative time the action began: its first source event (a typing entry's first
     * key). Absent in older polished files and whenever timing is unverified.
     */
    elapsedMs: z.number().int().nonnegative().optional(),
    sourceEventIds: z.array(z.string()).min(1),
    appName: z.string().max(120).optional(),
    documentTitle: z.string().max(200).optional(),
    elementLabel: z.string().max(120).optional(),
    elementRole: z.string().max(64).optional(),
    clipboard: ClipboardDataSchema.optional(),
    keyframePath: z.string().max(300).optional(),
    /**
     * M10: pre/post/crop artifacts of the action events folded into this action, including
     * unavailable ones and why — the first 30 in order; any more are counted, not listed.
     */
    artifacts: z.array(ArtifactRefSchema).max(30).optional(),
    artifactsOmitted: z.number().int().positive().optional(),
    inferred: z.boolean().optional(),
    verified: z.boolean().optional(),
    /** Redacted text the user typed during this action, when captured. */
    typedText: z.string().max(300).optional(),
    /** Only 'exact' text may be replayed as a literal; anything else needs confirmation. */
    textQuality: z.enum(['exact', 'uncertain']).optional(),
    clickButton: z.enum(['left', 'right', 'middle']).optional(),
    clickCount: z.number().int().positive().max(10).optional(),
    /** `poll`: the press was seen without its count or modifiers (unknown, not "none"). */
    pointerSource: z.enum(['monitor', 'poll']).optional(),
    /** Title of the window the clicked target was in, read at the click (window identity). */
    targetWindowTitle: z.string().max(300).optional(),
    clickX: z.number().int().optional(),
    clickY: z.number().int().optional(),
    /** Window-relative click offset (top-left of owning window). */
    clickWindowX: z.number().int().optional(),
    clickWindowY: z.number().int().optional(),
    /** Window size at record time — used to rescale the offset after resize. */
    windowWidth: z.number().int().nonnegative().optional(),
    windowHeight: z.number().int().nonnegative().optional(),
    /** How well the click/activation target was resolved. */
    targetResolution: TargetResolutionSchema.optional(),
    /** Semantic classification of typed/field values (never raw secrets). */
    inputKind: ValueCategorySchema.optional(),
    /** Screen-state id observed immediately before this action. */
    screenBeforeId: z.string().max(80).optional(),
    /** Screen-state id observed as a result of this action. */
    screenAfterId: z.string().max(80).optional(),
    /** Changed-only fields after the action (omit unchanged). */
    screenAfter: ScreenAfterDeltaSchema.optional(),
    /** Idle/wait duration preceding this action (ms). */
    waitedMs: z.number().int().nonnegative().optional(),
    /** Semantic shortcut / clipboard operation when known. */
    semanticOp: SemanticOpSchema.optional(),
    elementBounds: ElementBoundsSchema.optional(),
    /** L1 denoised op: fill_field / transfer / reveal when merged. */
    l1Op: z.enum(['fill_field', 'transfer', 'reveal']).optional(),
    transferSourceLabel: z.string().max(120).optional(),
    transferDestLabel: z.string().max(120).optional(),
    clipboardPairId: z.string().max(80).optional(),
    listContext: ListContextSchema.optional(),
    clickModifiers: ClickModifiersSchema.optional(),
    elementNorm: ElementNormSchema.optional(),
    /** Aggregated scroll for reveal actions. */
    scrollAxis: z.enum(['vertical', 'horizontal']).optional(),
    scrollDelta: z.number().optional(),
    narrationText: z.string().max(800).optional(),
    marker: NarrationMarkerSchema.optional(),
    userInitiated: z.boolean().optional()
  })
  .strict()

export type PolishedAction = z.infer<typeof PolishedActionSchema>

export const PolishedSessionSchema = z
  .object({
    sessionId: z.string(),
    schemaVersion: z.literal(SCHEMA_VERSION),
    polishedAt: z.string().datetime(),
    sequenceRange: z.object({
      min: z.number().int().nonnegative(),
      max: z.number().int().nonnegative()
    }),
    actions: z.array(PolishedActionSchema),
    /** Clock behind action elapsedMs; absent in older polished files (treat as unverified). */
    timing: z.enum(['monotonic', 'legacy_unverified']).optional(),
    /**
     * How narration was placed on the timeline. `audio_start_main_receipt`: from the recorded
     * audio start (uncertain by one IPC hop), clipped at the first pause. `audio_offset_unverified`:
     * no audio start was recorded, so audio was assumed to start at session start (approximate).
     */
    narrationTiming: z.enum(['audio_start_main_receipt', 'audio_offset_unverified']).optional(),
    /** Final activity groups for hierarchical model packing. */
    segments: z.array(ActivitySegmentSchema).optional(),
    /**
     * Candidate boundaries only: every gap of at least 4s between consecutive actions (the
     * spec's initial heuristic). Never splits segments by itself; later semantic segmentation
     * decides. Present only with verified timing.
     */
    segmentCandidates: z.array(SegmentCandidateSchema).optional(),
    /** Capture sources declared unavailable for this recording (missing evidence, not absence). */
    captureGaps: z.array(z.enum(['keyboard'])).optional(),
    /** Compact screen-state reference table used by segments/actions. */
    screens: z.array(ScreenStateRefSchema).optional()
  })
  .strict()

export type PolishedSession = z.infer<typeof PolishedSessionSchema>

export const WorkflowStepCategorySchema = z.enum([
  'navigation',
  'interaction',
  'data_entry',
  'execution',
  'verification',
  'error_recovery',
  'other'
])

/** L1 / execution hints — resolver verbs must NOT appear as L2 intent. */
export const WorkflowActionTypeSchema = z.enum([
  'click',
  'type',
  'paste',
  'copy',
  'navigate',
  'select',
  'submit',
  'shortcut',
  'wait',
  'activate',
  'fill_field',
  'transfer',
  'reveal',
  'other'
])
export type WorkflowActionType = z.infer<typeof WorkflowActionTypeSchema>

/** L2 intent verbs — a step is a goal, not a recorded action. */
export const IntentVerbSchema = z.enum([
  'Locate',
  'Read',
  'Transform',
  'Fill',
  'Create',
  'Decide',
  'Verify',
  'Commit',
  'Wait'
])
export type IntentVerb = z.infer<typeof IntentVerbSchema>

export const ResolutionPolicySchema = z.enum(['auto', 'assist', 'stage'])
export type ResolutionPolicy = z.infer<typeof ResolutionPolicySchema>

export const StepRequirementSchema = z
  .object({
    ref: z.string().max(80).nullable(),
    account: z.string().max(200).nullable(),
    noModal: z.boolean().nullable(),
    policy: ResolutionPolicySchema,
    description: z.string().max(200).nullable()
  })
  .strict()

export type StepRequirement = z.infer<typeof StepRequirementSchema>

export const PositionStrategySchema = z.enum([
  'first_empty_row',
  'match_row',
  'newest',
  'last',
  'absolute'
])
export type PositionStrategy = z.infer<typeof PositionStrategySchema>

export const StepPositionSchema = z
  .object({
    strategy: PositionStrategySchema,
    column: z.string().max(40).nullable(),
    matchValue: z.string().max(200).nullable()
  })
  .strict()

export type StepPosition = z.infer<typeof StepPositionSchema>

export const StepEffectSchema = z
  .object({
    kind: z.enum(['row_count', 'readback', 'element_present', 'url_matches', 'other']),
    column: z.string().max(80).nullable(),
    equals: z.string().max(300).nullable(),
    delta: z.string().max(40).nullable(),
    detail: z.string().max(200).nullable()
  })
  .strict()

export type StepEffect = z.infer<typeof StepEffectSchema>

export const AuthorizationClassSchema = z.enum([
  'read',
  'bounded_write',
  'commit',
  'destructive'
])
export type AuthorizationClass = z.infer<typeof AuthorizationClassSchema>

export const WorkflowRetryHintSchema = z.enum([
  'none',
  'retry_once',
  'retry_until',
  'ask_user',
  'skip',
  'halt_and_return_control'
])
export type WorkflowRetryHint = z.infer<typeof WorkflowRetryHintSchema>

export const WorkflowStepAlternativeSchema = z
  .object({
    interpretation: z.string().min(1).max(300),
    confidence: z.number().min(0).max(1)
  })
  .strict()

export type WorkflowStepAlternative = z.infer<typeof WorkflowStepAlternativeSchema>

export const WorkflowStepSchema = z
  .object({
    order: z.number().int().positive(),
    action: z.string().min(1).max(400),
    category: WorkflowStepCategorySchema,
    appName: z.string().max(120).nullable(),
    evidenceEventIds: z.array(z.string()).min(1),
    confidence: z.number().min(0).max(1),
    /** OpenAI structured outputs require nullable (not optional) for new fields. */
    objective: z.string().max(300).nullable(),
    actionType: WorkflowActionTypeSchema.nullable(),
    targetRole: z.string().max(64).nullable(),
    targetLabel: z.string().max(120).nullable(),
    inputKind: ValueCategorySchema.nullable(),
    inputVariableKey: z.string().max(40).nullable(),
    inputLiteral: z.string().max(300).nullable(),
    preconditions: z.array(z.string().max(200)).max(6).nullable(),
    expectedChange: z.string().max(300).nullable(),
    completionCheck: z.string().max(300).nullable(),
    dependsOnSteps: z.array(z.number().int().positive()).max(20).nullable(),
    retryHint: WorkflowRetryHintSchema.nullable(),
    alternatives: z.array(WorkflowStepAlternativeSchema).max(3).nullable(),
    needsClarification: z.boolean().nullable(),
    /** L2 intent step id (stable across re-interpretation). */
    id: z.string().max(40).nullable(),
    intent: IntentVerbSchema.nullable(),
    summary: z.string().max(300).nullable(),
    requires: z.array(StepRequirementSchema).max(8).nullable(),
    /**
     * OpenAI structured outputs do not support z.record reliably — store as
     * key/value entries and convert at the edges when needed.
     */
    params: z
      .array(z.object({ key: z.string().max(40), value: z.string().max(200) }).strict())
      .max(20)
      .nullable(),
    position: StepPositionSchema.nullable(),
    effect: z.array(StepEffectSchema).max(6).nullable(),
    idempotencyKey: z.string().max(120).nullable(),
    onFail: WorkflowRetryHintSchema.nullable(),
    authorization: AuthorizationClassSchema.nullable()
  })
  .strict()

export type WorkflowStep = z.infer<typeof WorkflowStepSchema>
export type WorkflowStepParam = { key: string; value: string }

export const WorkflowVariableSchema = z
  .object({
    key: z.string().max(40),
    label: z.string().max(120),
    kind: z.enum(['document', 'url', 'recipient', 'text', 'search', 'message', 'filename', 'date']),
    exampleSanitized: z.string().max(200).nullable()
  })
  .strict()

export type WorkflowVariable = z.infer<typeof WorkflowVariableSchema>

export const AddressKindSchema = z.enum(['url', 'file', 'deeplink', 'record', 'app_doc'])
export type AddressKind = z.infer<typeof AddressKindSchema>

export const AddressVerifySchema = z
  .object({
    urlMatches: z.string().max(300).nullable(),
    elementPresent: z
      .object({
        text: z.string().max(120).nullable(),
        role: z.string().max(64).nullable()
      })
      .nullable(),
    accountIndicator: z.string().max(200).nullable()
  })
  .strict()

export type AddressVerify = z.infer<typeof AddressVerifySchema>

export const AddressHealthSchema = z
  .object({
    attempts: z.number().int().nonnegative(),
    successes: z.number().int().nonnegative(),
    lastOk: z.string().datetime().nullable()
  })
  .strict()

export type AddressHealth = z.infer<typeof AddressHealthSchema>

/** First-class destination — shared across steps, repairable in one place. */
export const AddressSchema = z
  .object({
    id: z.string().min(1).max(80),
    kind: AddressKindSchema,
    template: z.string().max(500),
    params: z
      .array(z.object({ key: z.string().max(40), value: z.string().max(200) }).strict())
      .max(20)
      .nullable(),
    identityAccount: z.string().max(200).nullable(),
    identityProvider: z.string().max(80).nullable(),
    stability: z.enum(['high', 'medium', 'low']),
    verify: AddressVerifySchema,
    fallback: z.array(z.string().max(80)).max(4).nullable(),
    health: AddressHealthSchema.nullable(),
    policy: ResolutionPolicySchema,
    needsReview: z.boolean().nullable()
  })
  .strict()

export type Address = z.infer<typeof AddressSchema>

export const WorkflowBranchSchema = z
  .object({
    id: z.string().max(40),
    atStepId: z.string().max(40),
    condition: z.string().max(300),
    /** Required — narration vs cross-run; missing source → question, not branch. */
    source: z.enum(['narration', 'cross_run', 'user']),
    confidence: z.number().min(0).max(1),
    /**
     * M11: recorded evidence (canonical event ids) the branch rests on. New interpretations
     * keep a branch only with known evidence; legacy stored branches have none.
     */
    evidenceEventIds: z.array(z.string().max(80)).max(10).optional()
  })
  .strict()

export type WorkflowBranch = z.infer<typeof WorkflowBranchSchema>

/** Model-facing branch: evidence aliases are required-nullable (Structured Outputs). */
export const ModelWorkflowBranchSchema = WorkflowBranchSchema.extend({
  evidenceEventIds: z.array(z.string().max(80)).max(10).nullable()
}).strict()

/**
 * M11: whether an interpretation may be executed, decided deterministically. Schema parse
 * success is not readiness; legacy workflows without this are not executable.
 */
export const WorkflowReadinessSchema = z
  .object({
    executable: z.boolean(),
    reasons: z.array(z.string().max(120)).max(40)
  })
  .strict()

export type WorkflowReadiness = z.infer<typeof WorkflowReadinessSchema>

export const AuthorizationScopeSchema = z
  .object({
    destinations: z.array(z.string().max(80)).max(20),
    level: AuthorizationClassSchema,
    expires: z.string().datetime().nullable()
  })
  .strict()

export type AuthorizationScope = z.infer<typeof AuthorizationScopeSchema>

export const WorkflowQuestionSchema = z
  .object({
    id: z.string().max(40),
    prompt: z.string().min(1).max(400),
    relatedStepId: z.string().max(40).nullable(),
    kind: z.enum([
      'branch',
      'value_source',
      'position',
      'search_intent',
      'absolute_position',
      'other'
    ])
  })
  .strict()

export type WorkflowQuestion = z.infer<typeof WorkflowQuestionSchema>

export const ExtractedWorkflowSchema = z
  .object({
    title: z.string().min(1).max(160),
    goal: z.string().max(400).nullable(),
    summary: z.string().min(1).max(800),
    outcome: z.enum(['completed', 'partial', 'failed', 'unknown']),
    steps: z.array(WorkflowStepSchema).min(1).max(80),
    warnings: z.array(z.string().max(300)).max(20),
    /** OpenAI structured outputs require nullable (not optional). */
    variables: z.array(WorkflowVariableSchema).max(20).nullable(),
    addresses: z.array(AddressSchema).max(20).nullable(),
    commits: z.array(z.string().max(40)).max(20).nullable(),
    writes: z.array(z.string().max(80)).max(20).nullable(),
    inputs: z.array(z.string().max(40)).max(20).nullable(),
    authorizationScope: AuthorizationScopeSchema.nullable(),
    branches: z.array(WorkflowBranchSchema).max(20).nullable(),
    questions: z.array(WorkflowQuestionSchema).max(30).nullable(),
    readiness: WorkflowReadinessSchema.optional()
  })
  .strict()

export type ExtractedWorkflow = z.infer<typeof ExtractedWorkflowSchema>

/**
 * Lean schema for OpenAI Structured Outputs.
 * Addresses are injected deterministically — the model must leave them null.
 * Avoids deep Address trees that break Responses API parsing.
 */
export const ModelExtractedWorkflowSchema = z
  .object({
    title: z.string().min(1).max(160),
    goal: z.string().max(400).nullable(),
    summary: z.string().min(1).max(800),
    outcome: z.enum(['completed', 'partial', 'failed', 'unknown']),
    steps: z.array(WorkflowStepSchema).min(1).max(80),
    warnings: z.array(z.string().max(300)).max(20),
    variables: z.array(WorkflowVariableSchema).max(20).nullable(),
    /** Always null from the model — filled from deterministic extractAddresses. */
    addresses: z.null(),
    commits: z.array(z.string().max(40)).max(20).nullable(),
    writes: z.array(z.string().max(80)).max(20).nullable(),
    inputs: z.array(z.string().max(40)).max(20).nullable(),
    authorizationScope: AuthorizationScopeSchema.nullable(),
    branches: z.array(ModelWorkflowBranchSchema).max(20).nullable(),
    questions: z.array(WorkflowQuestionSchema).max(30).nullable()
  })
  .strict()

export type ModelExtractedWorkflow = z.infer<typeof ModelExtractedWorkflowSchema>

export const RunFailureCodeSchema = z.enum([
  'target_not_found',
  'target_ambiguous',
  'precondition_unmet',
  'navigation_failed',
  'address_stale',
  'auth_required',
  'wrong_identity',
  'value_mismatch',
  'unexpected_state',
  'branch_unknown',
  'timeout',
  'out_of_scope',
  'repair_exhausted'
])
export type RunFailureCode = z.infer<typeof RunFailureCodeSchema>

export const RunModeSchema = z.enum(['simulated', 'supervised', 'authorized'])
export type RunMode = z.infer<typeof RunModeSchema>

/** Fill nullable fields so legacy stored steps still validate. */
export function withWorkflowStepDefaults<T extends Record<string, unknown>>(
  step: T
): T & {
  objective: string | null
  actionType: WorkflowActionType | null
  targetRole: string | null
  targetLabel: string | null
  inputKind: ValueCategory | null
  inputVariableKey: string | null
  inputLiteral: string | null
  preconditions: string[] | null
  expectedChange: string | null
  completionCheck: string | null
  dependsOnSteps: number[] | null
  retryHint: WorkflowRetryHint | null
  alternatives: WorkflowStepAlternative[] | null
  needsClarification: boolean | null
  id: string | null
  intent: IntentVerb | null
  summary: string | null
  requires: StepRequirement[] | null
  params: WorkflowStepParam[] | null
  position: StepPosition | null
  effect: StepEffect[] | null
  idempotencyKey: string | null
  onFail: WorkflowRetryHint | null
  authorization: AuthorizationClass | null
} {
  return {
    ...step,
    objective: (step.objective as string | null | undefined) ?? null,
    actionType: (step.actionType as WorkflowActionType | null | undefined) ?? null,
    targetRole: (step.targetRole as string | null | undefined) ?? null,
    targetLabel: (step.targetLabel as string | null | undefined) ?? null,
    inputKind: (step.inputKind as ValueCategory | null | undefined) ?? null,
    inputVariableKey: (step.inputVariableKey as string | null | undefined) ?? null,
    inputLiteral: (step.inputLiteral as string | null | undefined) ?? null,
    preconditions: (step.preconditions as string[] | null | undefined) ?? null,
    expectedChange: (step.expectedChange as string | null | undefined) ?? null,
    completionCheck: (step.completionCheck as string | null | undefined) ?? null,
    dependsOnSteps: (step.dependsOnSteps as number[] | null | undefined) ?? null,
    retryHint: (step.retryHint as WorkflowRetryHint | null | undefined) ?? null,
    alternatives: (step.alternatives as WorkflowStepAlternative[] | null | undefined) ?? null,
    needsClarification: (step.needsClarification as boolean | null | undefined) ?? null,
    id: (step.id as string | null | undefined) ?? null,
    intent: (step.intent as IntentVerb | null | undefined) ?? null,
    summary: (step.summary as string | null | undefined) ?? null,
    requires: (step.requires as StepRequirement[] | null | undefined) ?? null,
    params: normalizeStepParams(step.params),
    position: (step.position as StepPosition | null | undefined) ?? null,
    effect: (step.effect as StepEffect[] | null | undefined) ?? null,
    idempotencyKey: (step.idempotencyKey as string | null | undefined) ?? null,
    onFail: (step.onFail as WorkflowRetryHint | null | undefined) ?? null,
    authorization: (step.authorization as AuthorizationClass | null | undefined) ?? null
  }
}

/** Accept legacy record-shaped params or entry arrays. */
export function normalizeStepParams(raw: unknown): WorkflowStepParam[] | null {
  if (raw == null) return null
  if (Array.isArray(raw)) {
    const entries = raw
      .filter(
        (e): e is { key: string; value: string } =>
          !!e &&
          typeof e === 'object' &&
          typeof (e as { key?: unknown }).key === 'string' &&
          typeof (e as { value?: unknown }).value === 'string'
      )
      .map((e) => ({ key: e.key.slice(0, 40), value: e.value.slice(0, 200) }))
    return entries.length ? entries : null
  }
  if (typeof raw === 'object') {
    const entries = Object.entries(raw as Record<string, unknown>)
      .filter(([, v]) => typeof v === 'string')
      .map(([key, value]) => ({
        key: key.slice(0, 40),
        value: String(value).slice(0, 200)
      }))
    return entries.length ? entries : null
  }
  return null
}

export function normalizeExtractedWorkflow(raw: unknown): ExtractedWorkflow | null {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Record<string, unknown>
  const steps = Array.isArray(data.steps)
    ? data.steps.map((s) =>
        typeof s === 'object' && s ? withWorkflowStepDefaults(s as Record<string, unknown>) : s
      )
    : data.steps
  const parsed = ExtractedWorkflowSchema.safeParse({
    ...data,
    steps,
    addresses: data.addresses ?? null,
    commits: data.commits ?? null,
    writes: data.writes ?? null,
    inputs: data.inputs ?? null,
    authorizationScope: data.authorizationScope ?? null,
    branches: data.branches ?? null,
    questions: data.questions ?? null
  })
  return parsed.success ? parsed.data : null
}

export const StoredVariablesSchema = z
  .object({
    sessionId: z.string(),
    schemaVersion: z.literal(SCHEMA_VERSION),
    extractedAt: z.string().datetime(),
    variables: z.array(WorkflowVariableSchema)
  })
  .strict()

export type StoredVariables = z.infer<typeof StoredVariablesSchema>

/** Alias matching the product naming in the summarizer spec. */
export const WorkflowSchema = ExtractedWorkflowSchema

export const TokenUsageSchema = z
  .object({
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative()
  })
  .strict()

export type TokenUsage = z.infer<typeof TokenUsageSchema>

export const StoredWorkflowResultSchema = z
  .object({
    sessionId: z.string(),
    schemaVersion: z.literal(SCHEMA_VERSION),
    extractedAt: z.string().datetime(),
    model: z.string().max(80),
    workflow: ExtractedWorkflowSchema,
    usage: TokenUsageSchema.optional(),
    /** M1-HF: binds a reviewed result to its approval, attempt and observed receipts. */
    provenance: z
      .object({
        workflowId: z.string().max(80),
        reviewRevision: z.number().int().positive(),
        reviewDigest: z.string().regex(/^[a-f0-9]{64}$/),
        attemptId: z.string().max(80),
        partial: z.boolean(),
        receipts: z.array(StageReceiptSchema).max(6),
        /** M15: the interpretation exactly as produced; a local edit no longer matches. */
        workflowDigest: z.string().regex(/^[a-f0-9]{64}$/).optional()
      })
      .strict()
      .optional()
  })
  .strict()

export type StoredWorkflowResult = z.infer<typeof StoredWorkflowResultSchema>

// ── Automation script (compiled executable ops) ──

export const AutomationOpKindSchema = z.enum([
  'open_app',
  'open_url',
  'activate_element',
  'click_at',
  'scroll',
  'keystroke',
  'type_text',
  'set_clipboard',
  'wait_for',
  'ask_user',
  'manual'
])

export type AutomationOpKind = z.infer<typeof AutomationOpKindSchema>

export const WaitForConditionSchema = z.enum([
  'app_frontmost',
  'window_title_contains',
  'element_exists'
])

export type WaitForCondition = z.infer<typeof WaitForConditionSchema>

/**
 * Flat op shape (nullable fields) for OpenAI Structured Outputs.
 * Discriminated by `op`; unused fields are null.
 */
export const AutomationOpSchema = z
  .object({
    op: AutomationOpKindSchema,
    stepOrder: z.number().int().positive(),
    evidenceEventIds: z.array(z.string()).min(1),
    confidence: z.number().min(0).max(1),
    timeoutMs: z.number().int().positive().max(120_000),
    /** Human-readable label for the run ledger. */
    label: z.string().max(200).nullable(),
    appName: z.string().max(120).nullable(),
    appBundleId: z.string().max(200).nullable(),
    url: z.string().max(500).nullable(),
    urlVariableKey: z.string().max(40).nullable(),
    elementRole: z.string().max(64).nullable(),
    elementLabel: z.string().max(120).nullable(),
    elementPath: z.array(z.string().max(80)).max(3).nullable(),
    chord: z.string().max(64).nullable(),
    variableKey: z.string().max(40).nullable(),
    /**
     * Constant text to type when the recording showed the same text every time.
     * Ignored when `variableKey` is set — variables always win.
     */
    literalText: z.string().max(500).nullable(),
    waitCondition: WaitForConditionSchema.nullable(),
    waitValue: z.string().max(200).nullable(),
    prompt: z.string().max(300).nullable(),
    /** Absolute screen point for click_at (top-left origin). */
    clickX: z.number().int().nullable(),
    clickY: z.number().int().nullable(),
    /** Window-relative click offset — preferred over absolute when available. */
    clickWindowX: z.number().int().nullable().optional(),
    clickWindowY: z.number().int().nullable().optional(),
    /** Recorded window size for rescaling the offset after resize. */
    windowWidth: z.number().int().nonnegative().nullable().optional(),
    windowHeight: z.number().int().nonnegative().nullable().optional(),
    /**
     * Title of the recorded window the offset belongs to. A coordinate is replayed only in a live
     * window of the verified app with exactly this title; without it the point is unresolved.
     */
    windowTitle: z.string().max(300).nullable().optional(),
    /** M11: `poll` = the press was observed without its count/modifiers; not replayable. */
    pointerSource: z.enum(['monitor', 'poll']).nullable().optional(),
    clickButton: z.enum(['left', 'right', 'middle']).nullable().optional(),
    clickCount: z.number().int().positive().max(10).nullable().optional(),
    /** Modifier flags for click_at — all fields required-nullable for Structured Outputs. */
    clickModifiers: z
      .object({
        cmd: z.boolean().nullable(),
        opt: z.boolean().nullable(),
        ctrl: z.boolean().nullable(),
        shift: z.boolean().nullable()
      })
      .strict()
      .nullable()
      .optional(),
    /** Scroll wheel: axis + signed delta (positive = down / right). */
    scrollAxis: z.enum(['vertical', 'horizontal']).nullable().optional(),
    scrollDelta: z.number().nullable().optional()
  })
  .strict()

export type AutomationOp = z.infer<typeof AutomationOpSchema>

export const AutomationScriptSchema = z
  .object({
    ops: z.array(AutomationOpSchema).min(1).max(200),
    warnings: z.array(z.string().max(300)).max(20)
  })
  .strict()

export type AutomationScript = z.infer<typeof AutomationScriptSchema>

export const StoredAutomationScriptSchema = z
  .object({
    sessionId: z.string(),
    schemaVersion: z.literal(SCHEMA_VERSION),
    compiledAt: z.string().datetime(),
    model: z.string().max(80),
    script: AutomationScriptSchema,
    /** True when editor steps changed after compile — recompile before next run. */
    stale: z.boolean().optional(),
    usage: TokenUsageSchema.optional()
  })
  .strict()

export type StoredAutomationScript = z.infer<typeof StoredAutomationScriptSchema>

/** Safe session id for filenames: alphanumeric, underscore, hyphen. */
export const SessionIdSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z0-9_-]+$/, 'Invalid session id')

export function parseTelemetryEvent(raw: unknown): TelemetryEvent {
  return TelemetryEventSchema.parse(raw)
}

export function safeParseTelemetryEvent(raw: unknown): TelemetryEvent | null {
  const result = TelemetryEventSchema.safeParse(raw)
  return result.success ? result.data : null
}
