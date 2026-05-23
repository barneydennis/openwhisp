import AppKit
import ApplicationServices
import Foundation

struct PermissionState: Codable {
    let microphone: String
    let accessibility: Bool
    let inputMonitoring: Bool
    let postEvents: Bool
}

struct FocusState: Codable {
    let canPaste: Bool
    let role: String?
    let appName: String?
    let bundleIdentifier: String?
    let processIdentifier: Int32?
}

struct OkState: Codable {
    let ok: Bool
}

struct EventMessage: Codable {
    let type: String
    let message: String?
}

private let rightCommandKeyCode: Int64 = 54
private let fnKeyCode: Int64 = 63
private let escapeKeyCode: Int64 = 53
private let commandModifier: CGEventFlags = .maskCommand
private let fnModifier: CGEventFlags = .maskSecondaryFn
private let maxTapDurationSeconds: Double = 0.25
private let doubleTapWindowSeconds: Double = 0.4

enum TriggerMode: String {
    case fn
    case rightCommandDouble = "right-cmd-double"
    case rightCommandSingle = "right-cmd-single"
}

private var activeTriggerMode: TriggerMode = .rightCommandDouble
private var triggerIsDown = false
private var triggerPressTime: TimeInterval = 0
private var lastCleanTapTime: TimeInterval = 0
private var keyPressedDuringHold = false

func emitJSON<T: Encodable>(_ value: T) {
    let encoder = JSONEncoder()
    encoder.outputFormatting = []

    guard let data = try? encoder.encode(value) else {
        return
    }

    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}

func inputMonitoringGranted() -> Bool {
    if #available(macOS 10.15, *) {
        return CGPreflightListenEventAccess()
    }

    return true
}

func postEventsGranted() -> Bool {
    if #available(macOS 10.15, *) {
        return CGPreflightPostEventAccess()
    }

    return true
}

func buildPermissionState() -> PermissionState {
    PermissionState(
        microphone: "unknown",
        accessibility: AXIsProcessTrusted(),
        inputMonitoring: inputMonitoringGranted(),
        postEvents: postEventsGranted()
    )
}

func requestPermissions() -> PermissionState {
    let options = [
        kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true
    ] as CFDictionary

    _ = AXIsProcessTrustedWithOptions(options)

    if #available(macOS 10.15, *) {
        _ = CGRequestListenEventAccess()
        _ = CGRequestPostEventAccess()
    }

    return buildPermissionState()
}

func currentFocus() -> FocusState {
    let frontmostApplication = NSWorkspace.shared.frontmostApplication
    let appName = frontmostApplication?.localizedName
    let bundleIdentifier = frontmostApplication?.bundleIdentifier
    let processIdentifier = frontmostApplication.map { Int32($0.processIdentifier) }
    let systemWide = AXUIElementCreateSystemWide()
    var focusedRef: CFTypeRef?

    let focusedStatus = AXUIElementCopyAttributeValue(
        systemWide,
        kAXFocusedUIElementAttribute as CFString,
        &focusedRef
    )

    guard focusedStatus == .success, let focusedRef else {
        return FocusState(
            canPaste: false,
            role: nil,
            appName: appName,
            bundleIdentifier: bundleIdentifier,
            processIdentifier: processIdentifier
        )
    }

    let focused = unsafeBitCast(focusedRef, to: AXUIElement.self)

    var roleRef: CFTypeRef?
    let roleStatus = AXUIElementCopyAttributeValue(
        focused,
        kAXRoleAttribute as CFString,
        &roleRef
    )

    let role = roleStatus == .success ? (roleRef as? String) : nil
    let knownTextRoles: Set<String> = [
        kAXTextFieldRole as String,
        kAXTextAreaRole as String,
        "AXSearchField",
        kAXComboBoxRole as String,
        "AXWebArea"
    ]

    var valueSettable = DarwinBoolean(false)
    let valueStatus = AXUIElementIsAttributeSettable(
        focused,
        kAXValueAttribute as CFString,
        &valueSettable
    )

    var selectedTextRangeRef: CFTypeRef?
    let selectedTextRangeStatus = AXUIElementCopyAttributeValue(
        focused,
        kAXSelectedTextRangeAttribute as CFString,
        &selectedTextRangeRef
    )

    let canPaste =
        knownTextRoles.contains(role ?? "") ||
        (valueStatus == .success && valueSettable.boolValue) ||
        selectedTextRangeStatus == .success

    return FocusState(
        canPaste: canPaste,
        role: role,
        appName: appName,
        bundleIdentifier: bundleIdentifier,
        processIdentifier: processIdentifier
    )
}

func activateTargetApplication(bundleIdentifier: String?, processIdentifier: pid_t?) {
    var application: NSRunningApplication?

    if let processIdentifier, processIdentifier > 0 {
        application = NSRunningApplication(processIdentifier: processIdentifier)
    }

    if application == nil, let bundleIdentifier, !bundleIdentifier.isEmpty {
        application = NSRunningApplication.runningApplications(withBundleIdentifier: bundleIdentifier).first
    }

    application?.unhide()
    _ = application?.activate(options: [.activateIgnoringOtherApps])
    usleep(260_000)
}

func pasteClipboardContents(bundleIdentifier: String?, processIdentifier: pid_t?) -> Bool {
    guard postEventsGranted() else {
        return false
    }

    activateTargetApplication(bundleIdentifier: bundleIdentifier, processIdentifier: processIdentifier)

    let commandKeyCode: CGKeyCode = 55
    let keyCodeV: CGKeyCode = 9
    guard let source = CGEventSource(stateID: .combinedSessionState),
          let commandDown = CGEvent(keyboardEventSource: source, virtualKey: commandKeyCode, keyDown: true),
          let keyDown = CGEvent(keyboardEventSource: source, virtualKey: keyCodeV, keyDown: true),
          let keyUp = CGEvent(keyboardEventSource: source, virtualKey: keyCodeV, keyDown: false),
          let commandUp = CGEvent(keyboardEventSource: source, virtualKey: commandKeyCode, keyDown: false)
    else {
        return false
    }

    commandDown.flags = .maskCommand
    keyDown.flags = .maskCommand
    keyUp.flags = .maskCommand
    commandUp.flags = []
    commandDown.post(tap: .cghidEventTap)
    usleep(12_000)
    keyDown.post(tap: .cghidEventTap)
    keyUp.post(tap: .cghidEventTap)
    usleep(12_000)
    commandUp.post(tap: .cghidEventTap)

    return true
}

private func expectedKeyCode() -> Int64 {
    switch activeTriggerMode {
    case .fn:
        return fnKeyCode
    case .rightCommandDouble, .rightCommandSingle:
        return rightCommandKeyCode
    }
}

private func triggerIsActive(flags: CGEventFlags) -> Bool {
    switch activeTriggerMode {
    case .fn:
        return flags.contains(fnModifier)
    case .rightCommandDouble, .rightCommandSingle:
        return flags.contains(commandModifier)
    }
}

private func handleCommandTap(now: TimeInterval, cleanTap: Bool) {
    guard cleanTap else {
        lastCleanTapTime = 0
        return
    }

    switch activeTriggerMode {
    case .rightCommandSingle:
        emitJSON(EventMessage(type: "toggle", message: nil))
    case .rightCommandDouble:
        if lastCleanTapTime > 0 && (now - lastCleanTapTime) <= doubleTapWindowSeconds {
            emitJSON(EventMessage(type: "toggle", message: nil))
            lastCleanTapTime = 0
        } else {
            lastCleanTapTime = now
        }
    case .fn:
        break
    }
}

private func eventTapCallback(
    proxy: CGEventTapProxy,
    type: CGEventType,
    event: CGEvent,
    userInfo: UnsafeMutableRawPointer?
) -> Unmanaged<CGEvent>? {
    if type == .keyDown {
        let downKeyCode = event.getIntegerValueField(.keyboardEventKeycode)
        if downKeyCode == escapeKeyCode {
            emitJSON(EventMessage(type: "cancel", message: nil))
        }
        if triggerIsDown {
            keyPressedDuringHold = true
        }
        return Unmanaged.passUnretained(event)
    }

    guard type == .flagsChanged else {
        return Unmanaged.passUnretained(event)
    }

    let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
    guard keyCode == expectedKeyCode() else {
        return Unmanaged.passUnretained(event)
    }

    let isDown = triggerIsActive(flags: event.flags)
    let now = ProcessInfo.processInfo.systemUptime

    if isDown && !triggerIsDown {
        triggerIsDown = true
        triggerPressTime = now
        keyPressedDuringHold = false

        if activeTriggerMode == .fn {
            emitJSON(EventMessage(type: "fnDown", message: nil))
        }
    } else if !isDown && triggerIsDown {
        triggerIsDown = false
        let duration = now - triggerPressTime
        let cleanTap = !keyPressedDuringHold && duration <= maxTapDurationSeconds

        if activeTriggerMode == .fn {
            emitJSON(EventMessage(type: "fnUp", message: nil))
        } else {
            handleCommandTap(now: now, cleanTap: cleanTap)
        }
    }

    return Unmanaged.passUnretained(event)
}

func listenForFnKey() -> Int32 {
    guard inputMonitoringGranted() else {
        emitJSON(EventMessage(type: "error", message: "Input Monitoring is not enabled for OpenWhisp."))
        return 1
    }

    let eventMask = CGEventMask(
        (1 << CGEventType.flagsChanged.rawValue) |
        (1 << CGEventType.keyDown.rawValue)
    )
    guard let tap = CGEvent.tapCreate(
        tap: .cgSessionEventTap,
        place: .headInsertEventTap,
        options: .listenOnly,
        eventsOfInterest: eventMask,
        callback: eventTapCallback,
        userInfo: nil
    ) else {
        emitJSON(EventMessage(type: "error", message: "OpenWhisp could not create the global trigger key listener."))
        return 1
    }

    let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
    CFRunLoopAddSource(CFRunLoopGetCurrent(), source, .commonModes)
    CGEvent.tapEnable(tap: tap, enable: true)
    CFRunLoopRun()

    return 0
}

let arguments = CommandLine.arguments

guard arguments.count >= 2 else {
    emitJSON(EventMessage(type: "error", message: "No helper command was provided."))
    exit(1)
}

switch arguments[1] {
case "permissions":
    if arguments.count >= 3 && arguments[2] == "request" {
        emitJSON(requestPermissions())
    } else {
        emitJSON(buildPermissionState())
    }
case "focus":
    emitJSON(currentFocus())
case "paste":
    let bundleIdentifier = arguments.count >= 3 ? arguments[2] : nil
    let processIdentifier = arguments.count >= 4 ? Int32(arguments[3]) : nil
    emitJSON(OkState(ok: pasteClipboardContents(bundleIdentifier: bundleIdentifier, processIdentifier: processIdentifier)))
case "listen":
    if arguments.count >= 3, let parsed = TriggerMode(rawValue: arguments[2]) {
        activeTriggerMode = parsed
    } else {
        activeTriggerMode = .rightCommandDouble
    }
    exit(listenForFnKey())
default:
    emitJSON(EventMessage(type: "error", message: "Unknown helper command."))
    exit(1)
}
