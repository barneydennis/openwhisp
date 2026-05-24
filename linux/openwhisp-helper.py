#!/usr/bin/env python3
"""Linux native helper for OpenWhisp — same JSON CLI as the macOS Swift helper."""

from __future__ import annotations

import glob
import json
import os
import select
import shutil
import struct
import subprocess
import sys
import time
from dataclasses import asdict, dataclass
from typing import Any, Callable, Optional

EVIOCGRAB = 0x40044590
INPUT_EVENT_FORMAT = "llHHi"
INPUT_EVENT_SIZE = struct.calcsize(INPUT_EVENT_FORMAT)

KEY_ESC = 1
KEY_RIGHTMETA = 126
KEY_RIGHTALT = 100
KEY_FN = 464

RIGHT_META_SCAN_CODES = {126}
RIGHT_ALT_KEY_CODES = {KEY_RIGHTALT}
FN_SCAN_CODES = {464}

SINGLE_TAP_MODES = {"right-cmd-single", "right-alt-single"}
DOUBLE_TAP_MODES = {"right-cmd-double", "right-alt-double"}

MAX_TAP_DURATION_SECONDS = 0.25
DOUBLE_TAP_WINDOW_SECONDS = 0.4


@dataclass
class PermissionState:
    microphone: str
    accessibility: bool
    inputMonitoring: bool
    postEvents: bool


@dataclass
class FocusState:
    canPaste: bool
    role: Optional[str]
    appName: Optional[str]
    bundleIdentifier: Optional[str]
    processIdentifier: Optional[int]
    atspiFocusPath: Optional[str]


@dataclass
class OkState:
    ok: bool


@dataclass
class SetupState:
    sessionType: str
    pasteTool: str
    atspiEnabled: bool
    inputDeviceAccess: bool
    inputGroupMember: bool
    desktopEnvironment: str
    installPasteCommand: str
    installPasteSteps: list[str]
    inputGroupCommand: str
    pasteIssue: Optional[str] = None


def emit_json(value: Any) -> None:
    sys.stdout.write(json.dumps(value, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def run_command(args: list[str], *, env: Optional[dict[str, str]] = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        args,
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )


PASTE_TOOL_PACKAGES = {
    "wtype": "wtype",
    "ydotool": "ydotool",
    "xdotool": "xdotool",
}


def arch_package_installed(package: str) -> Optional[bool]:
    if not shutil.which("pacman"):
        return None
    return run_command(["pacman", "-Qq", package]).returncode == 0


def tool_is_usable(name: str) -> bool:
    path = shutil.which(name)
    if not path or not os.path.isfile(path) or not os.access(path, os.X_OK):
        return False

    package = PASTE_TOOL_PACKAGES.get(name)
    if package:
        installed = arch_package_installed(package)
        if installed is False:
            return False

    return True


def atspi_enabled() -> bool:
    result = run_command(
        [
            "busctl",
            "--user",
            "get-property",
            "org.a11y.Bus",
            "/org/a11y/bus",
            "org.a11y.Status",
            "IsEnabled",
        ]
    )
    return result.returncode == 0 and "true" in result.stdout.lower()


def get_atspi_bus_address() -> Optional[str]:
    result = run_command(
        [
            "busctl",
            "--user",
            "call",
            "org.a11y.Bus",
            "/org/a11y/bus",
            "org.a11y.Bus",
            "GetAddress",
        ]
    )
    if result.returncode != 0:
        return None

    for token in result.stdout.replace('"', " ").split():
        if token.startswith("unix:"):
            return token
    return None


def atspi_busctl(args: list[str]) -> subprocess.CompletedProcess[str]:
    address = get_atspi_bus_address()
    if not address:
        return subprocess.CompletedProcess(args, 1, "", "AT-SPI bus unavailable")
    return run_command(["busctl", "--address", address, *args], env={**os.environ, "AT_SPI_BUS_ADDRESS": address})


def can_read_input_devices() -> bool:
    devices = glob.glob("/dev/input/event*")
    if not devices:
        return False
    return os.access(devices[0], os.R_OK)


def is_input_group_member() -> bool:
    import grp
    import pwd

    username = os.environ.get("USER") or os.environ.get("LOGNAME")
    if not username:
        return False

    try:
        group = grp.getgrnam("input")
    except KeyError:
        return False

    if username in group.gr_mem:
        return True

    try:
        user = pwd.getpwnam(username)
    except KeyError:
        return False

    return user.pw_gid == group.gr_gid


def paste_tool_available() -> bool:
    return detect_paste_tool() != "none"


def build_permission_state() -> PermissionState:
    accessibility = atspi_enabled()
    input_monitoring = can_read_input_devices()
    post_events = paste_tool_available()
    return PermissionState(
        microphone="unknown",
        accessibility=accessibility,
        inputMonitoring=input_monitoring,
        postEvents=post_events,
    )


def detect_desktop_environment() -> str:
    desktop = os.environ.get("XDG_CURRENT_DESKTOP", "").lower()
    if "kde" in desktop:
        return "kde"
    if "gnome" in desktop:
        return "gnome"
    return "other"


def session_type() -> str:
    return os.environ.get("XDG_SESSION_TYPE", "unknown").lower() or "unknown"


def wtype_supported_on_session() -> bool:
    """KWin on Wayland does not implement wtype's virtual keyboard protocol."""
    if session_type() != "wayland":
        return True
    return detect_desktop_environment() != "kde"


def ydotool_socket_path() -> Optional[str]:
    runtime = os.environ.get("XDG_RUNTIME_DIR")
    if runtime:
        candidate = os.path.join(runtime, ".ydotool_socket")
        if os.path.exists(candidate):
            return candidate

    candidate = f"/run/user/{os.getuid()}/.ydotool_socket"
    if os.path.exists(candidate):
        return candidate
    return None


def ydotool_ready() -> bool:
    return tool_is_usable("ydotool") and ydotool_socket_path() is not None


def read_clipboard_text() -> Optional[str]:
    if shutil.which("wl-paste"):
        result = run_command(["wl-paste", "--no-newline"])
        if result.returncode == 0:
            return result.stdout

    if shutil.which("xclip"):
        result = run_command(["xclip", "-selection", "clipboard", "-o"])
        if result.returncode == 0:
            return result.stdout

    return None


def detect_paste_tool() -> str:
    current_session = session_type()
    desktop = detect_desktop_environment()

    if current_session == "wayland" and desktop == "kde":
        return "ydotool" if ydotool_ready() else "none"

    if current_session == "wayland":
        if ydotool_ready():
            return "ydotool"
        if tool_is_usable("wtype") and wtype_supported_on_session():
            return "wtype"
        return "none"

    if tool_is_usable("xdotool"):
        return "xdotool"
    if ydotool_ready():
        return "ydotool"
    if tool_is_usable("wtype"):
        return "wtype"
    return "none"


def describe_paste_issue() -> Optional[str]:
    current_session = session_type()
    desktop = detect_desktop_environment()
    tool = detect_paste_tool()

    if tool != "none":
        return None

    if current_session == "wayland" and desktop == "kde":
        if tool_is_usable("wtype"):
            return (
                "wtype is installed but KDE Wayland does not support its virtual keyboard "
                "protocol. Install ydotool and start the ydotool user service."
            )
        if tool_is_usable("ydotool") and not ydotool_ready():
            return "ydotool is installed but the ydotool user service is not running."
        return "KDE Wayland needs ydotool for auto-paste."

    if current_session == "wayland" and tool_is_usable("wtype") and not wtype_supported_on_session():
        return "wtype is not supported by this Wayland compositor."

    if current_session == "wayland":
        return "Install ydotool or wtype for Wayland auto-paste."

    return "Install xdotool for X11 auto-paste."


YDOTOOL_SERVICE_COMMAND = "systemctl enable --now --user ydotool.service"


def recommended_install_steps() -> list[str]:
    current_session = session_type()
    desktop = detect_desktop_environment()

    if current_session == "wayland" and desktop == "kde":
        return ["sudo pacman -S ydotool", YDOTOOL_SERVICE_COMMAND]

    if current_session == "wayland":
        if ydotool_ready() or not tool_is_usable("ydotool"):
            return ["sudo pacman -S ydotool", YDOTOOL_SERVICE_COMMAND]
        return ["sudo pacman -S wtype"]

    return ["sudo pacman -S xdotool"]


def recommended_install_command() -> str:
    steps = recommended_install_steps()
    return steps[0] if steps else "sudo pacman -S ydotool"


def build_setup_state() -> SetupState:
    current_session = session_type()
    paste_tool = detect_paste_tool()

    return SetupState(
        sessionType=current_session,
        pasteTool=paste_tool,
        atspiEnabled=atspi_enabled(),
        inputDeviceAccess=can_read_input_devices(),
        inputGroupMember=is_input_group_member(),
        desktopEnvironment=detect_desktop_environment(),
        installPasteCommand=recommended_install_command(),
        installPasteSteps=recommended_install_steps(),
        inputGroupCommand="sudo usermod -aG input $USER",
        pasteIssue=describe_paste_issue(),
    )


def request_permissions() -> PermissionState:
    setup = build_setup_state()
    if setup.desktopEnvironment == "kde" and shutil.which("systemsettings"):
        run_command(["systemsettings", "kcm_access"])
    elif setup.desktopEnvironment == "gnome" and shutil.which("gnome-control-center"):
        run_command(["gnome-control-center", "universal-access"])
    return build_permission_state()


def parse_busctl_variant(raw: str) -> Any:
    stripped = raw.strip()
    if not stripped:
        return None
    if stripped.startswith("s "):
        return stripped[2:].strip().strip('"')
    if stripped.startswith("i "):
        try:
            return int(stripped.split()[1])
        except (IndexError, ValueError):
            return None
    if stripped.startswith("b "):
        return stripped.split()[1].lower() == "true"
    return stripped


def get_registry_path() -> Optional[str]:
    result = atspi_busctl(["tree", "org.a11y.atspi.Registry"])
    if result.returncode != 0:
        return None
    for line in result.stdout.splitlines():
        if "/org/a11y/atspi/accessible/root" in line:
            return "/org/a11y/atspi/accessible/root"
    return "/org/a11y/atspi/accessible/root"


def get_focus_path() -> Optional[str]:
    root = get_registry_path()
    if not root:
        return None

    result = atspi_busctl(
        [
            "call",
            "org.a11y.atspi.Registry",
            root,
            "org.a11y.atspi.Accessible",
            "GetFocus",
        ]
    )
    if result.returncode != 0:
        return None

    for token in result.stdout.replace('"', " ").split():
        if token.startswith("/org/a11y/atspi/"):
            return token
    return None


def get_accessible_property(path: str, interface: str, property_name: str) -> Any:
    result = atspi_busctl(
        [
            "get-property",
            "org.a11y.atspi.Registry",
            path,
            interface,
            property_name,
        ]
    )
    if result.returncode != 0:
        return None
    return parse_busctl_variant(result.stdout)


def get_active_app_name() -> Optional[str]:
    if shutil.which("hyprctl"):
        result = run_command(["hyprctl", "activewindow", "-j"])
        if result.returncode == 0:
            try:
                payload = json.loads(result.stdout)
                return payload.get("class") or payload.get("initialClass")
            except json.JSONDecodeError:
                pass

    if os.environ.get("XDG_SESSION_TYPE") == "x11" and shutil.which("xdotool"):
        result = run_command(["xdotool", "getactivewindow", "getwindowname"])
        if result.returncode == 0:
            name = result.stdout.strip()
            return name or None

    return None


def current_focus() -> FocusState:
    app_name = get_active_app_name()
    if not atspi_enabled():
        return FocusState(
            canPaste=False,
            role=None,
            appName=app_name,
            bundleIdentifier=None,
            processIdentifier=None,
            atspiFocusPath=None,
        )

    focus_path = get_focus_path()
    if not focus_path:
        return FocusState(
            canPaste=False,
            role=None,
            appName=app_name,
            bundleIdentifier=None,
            processIdentifier=None,
            atspiFocusPath=None,
        )

    role = get_accessible_property(focus_path, "org.a11y.atspi.Accessible", "Role")
    name = get_accessible_property(focus_path, "org.a11y.atspi.Accessible", "Name")
    states = get_accessible_property(focus_path, "org.a11y.atspi.Accessible", "StateSet")

    editable_roles = {
        "entry",
        "password text",
        "text",
        "document text",
        "combo box",
        "spin button",
        "terminal",
    }
    role_text = str(role or "").lower()
    can_paste = any(editable in role_text for editable in editable_roles)

    if not can_paste and isinstance(states, str):
        can_paste = "editable" in states.lower()

    return FocusState(
        canPaste=can_paste,
        role=str(role) if role else None,
        appName=str(name) if name else app_name,
        bundleIdentifier=None,
        processIdentifier=None,
        atspiFocusPath=focus_path,
    )


def focus_atspi_path(path: Optional[str]) -> bool:
    if not path or not atspi_enabled():
        return False

    result = atspi_busctl(
        [
            "call",
            "org.a11y.atspi.Registry",
            path,
            "org.a11y.atspi.Accessible",
            "Focus",
        ]
    )
    if result.returncode == 0:
        time.sleep(0.12)
        return True
    return False


def activate_target_window(app_name: Optional[str]) -> bool:
    if not app_name:
        return False

    session_type = os.environ.get("XDG_SESSION_TYPE", "").lower()
    if session_type == "x11" and shutil.which("xdotool"):
        result = run_command(["xdotool", "search", "--name", app_name, "windowactivate"])
        if result.returncode == 0:
            time.sleep(0.12)
            return True

    if shutil.which("hyprctl"):
        result = run_command(["hyprctl", "dispatch", "focuswindow", f"class:^{app_name}$"])
        if result.returncode == 0:
            time.sleep(0.12)
            return True

    return False


def paste_with_ydotool() -> bool:
    if not ydotool_ready():
        return False
    return run_command(["ydotool", "key", "29:1", "47:1", "47:0", "29:0"]).returncode == 0


def paste_with_wtype() -> bool:
    if not tool_is_usable("wtype") or not wtype_supported_on_session():
        return False

    result = run_command(["wtype", "-M", "ctrl", "-P", "v"])
    if result.returncode != 0:
        return False
    stderr = (result.stderr or "").lower()
    return "virtual keyboard" not in stderr and "compositor does not support" not in stderr


def paste_with_tool() -> bool:
    current_session = session_type()
    desktop = detect_desktop_environment()

    if current_session == "wayland" and desktop == "kde":
        return paste_with_ydotool()

    if current_session == "wayland":
        if paste_with_ydotool():
            return True
        return paste_with_wtype()

    if shutil.which("xdotool"):
        return run_command(["xdotool", "key", "ctrl+v"]).returncode == 0
    if paste_with_ydotool():
        return True
    return paste_with_wtype()


def get_caret_offset(focus_path: str) -> Optional[int]:
    result = atspi_busctl(
        [
            "call",
            "org.a11y.atspi.Registry",
            focus_path,
            "org.a11y.atspi.Text",
            "GetCaretOffset",
        ]
    )
    if result.returncode != 0:
        return None

    parsed = parse_busctl_variant(result.stdout)
    return parsed if isinstance(parsed, int) else None


def insert_text_at_spi(focus_path: str, text: str) -> bool:
    if not text or not atspi_enabled():
        return False

    caret = get_caret_offset(focus_path)
    if caret is None:
        caret = 0

    escaped = text.replace("\\", "\\\\").replace('"', '\\"')
    result = atspi_busctl(
        [
            "call",
            "org.a11y.atspi.Registry",
            focus_path,
            "org.a11y.atspi.Text",
            "InsertText",
            "iis",
            str(caret),
            str(caret),
            escaped,
        ]
    )
    return result.returncode == 0


def paste_via_atspi_insert(atspi_focus_path: Optional[str]) -> bool:
    if not atspi_focus_path or not atspi_enabled():
        return False

    text = read_clipboard_text()
    if not text:
        return False

    return insert_text_at_spi(atspi_focus_path, text)


def paste_with_atspi() -> bool:
    focus_path = get_focus_path()
    if not focus_path:
        return False

    result = atspi_busctl(
        [
            "call",
            "org.a11y.atspi.Registry",
            focus_path,
            "org.a11y.atspi.Text",
            "GetText",
            "ii",
            "0",
            "0",
        ]
    )
    if result.returncode != 0:
        return False

    # If the text interface exists, fall back to keyboard paste — direct insert needs clipboard sync.
    return paste_with_tool()


def paste_clipboard_contents(
    _bundle_identifier: Optional[str],
    _process_identifier: Optional[int],
    atspi_focus_path: Optional[str] = None,
    app_name: Optional[str] = None,
) -> bool:
    focused = focus_atspi_path(atspi_focus_path)
    if not focused:
        activate_target_window(app_name)

    if paste_with_tool():
        return True

    if paste_via_atspi_insert(atspi_focus_path):
        return True

    if atspi_enabled():
        return paste_with_atspi()
    return False


def diagnose_paste() -> dict[str, Any]:
    wtype_result = None
    if tool_is_usable("wtype"):
        wtype_result = run_command(["wtype", "-M", "ctrl", "-P", "v"])

    return {
        "sessionType": session_type(),
        "desktopEnvironment": detect_desktop_environment(),
        "pasteTool": detect_paste_tool(),
        "pasteIssue": describe_paste_issue(),
        "installPasteCommand": recommended_install_command(),
        "installPasteSteps": recommended_install_steps(),
        "atspiEnabled": atspi_enabled(),
        "wtypeInstalled": tool_is_usable("wtype"),
        "wtypeSupported": wtype_supported_on_session(),
        "wtypeExitCode": None if wtype_result is None else wtype_result.returncode,
        "wtypeStderr": None if wtype_result is None else (wtype_result.stderr or "").strip() or None,
        "ydotoolInstalled": tool_is_usable("ydotool"),
        "ydotoolReady": ydotool_ready(),
        "ydotoolSocket": ydotool_socket_path(),
        "clipboardReadable": read_clipboard_text() is not None,
    }


def open_input_devices() -> list[int]:
    handles: list[int] = []
    for device_path in sorted(glob.glob("/dev/input/event*")):
        if not os.access(device_path, os.R_OK):
            continue
        try:
            handle = os.open(device_path, os.O_RDONLY | os.O_NONBLOCK)
            try:
                import fcntl

                fcntl.ioctl(handle, EVIOCGRAB, 1)
            except OSError:
                pass
            handles.append(handle)
        except OSError:
            continue
    return handles


def close_input_devices(handles: list[int]) -> None:
    for handle in handles:
        try:
            os.close(handle)
        except OSError:
            pass


def trigger_key_codes(mode: str) -> set[int]:
    if mode == "fn":
        return FN_SCAN_CODES
    if mode.startswith("right-alt"):
        return RIGHT_ALT_KEY_CODES
    return RIGHT_META_SCAN_CODES


def listen_for_trigger(mode: str) -> int:
    if not can_read_input_devices():
        emit_json(
            {
                "type": "error",
                "message": "Input device access is not available. Add your user to the input group or use Ctrl+Shift+Space.",
            }
        )
        return 1

    handles = open_input_devices()
    if not handles:
        emit_json(
            {
                "type": "error",
                "message": "OpenWhisp could not open any input devices for global trigger listening.",
            }
        )
        return 1

    expected_codes = trigger_key_codes(mode)
    trigger_is_down = False
    trigger_press_time = 0.0
    last_clean_tap_time = 0.0
    key_pressed_during_hold = False

    def handle_command_tap(now: float, clean_tap: bool) -> None:
        nonlocal last_clean_tap_time
        if not clean_tap:
            last_clean_tap_time = 0.0
            return

        if mode in SINGLE_TAP_MODES:
            emit_json({"type": "toggle", "message": None})
            return

        if mode in DOUBLE_TAP_MODES:
            if last_clean_tap_time > 0 and (now - last_clean_tap_time) <= DOUBLE_TAP_WINDOW_SECONDS:
                emit_json({"type": "toggle", "message": None})
                last_clean_tap_time = 0.0
            else:
                last_clean_tap_time = now

    try:
        while True:
            ready, _, _ = select.select(handles, [], [], 0.2)
            now = time.monotonic()
            for handle in ready:
                try:
                    data = os.read(handle, INPUT_EVENT_SIZE * 8)
                except OSError:
                    continue

                for offset in range(0, len(data), INPUT_EVENT_SIZE):
                    chunk = data[offset : offset + INPUT_EVENT_SIZE]
                    if len(chunk) != INPUT_EVENT_SIZE:
                        continue

                    _sec, _usec, event_type, event_code, value = struct.unpack(INPUT_EVENT_FORMAT, chunk)
                    if event_type != 1:
                        continue

                    if event_code == KEY_ESC and value == 1:
                        emit_json({"type": "cancel", "message": None})
                        continue

                    if event_code not in expected_codes:
                        if trigger_is_down and value == 1:
                            key_pressed_during_hold = True
                        continue

                    if value == 1 and not trigger_is_down:
                        trigger_is_down = True
                        trigger_press_time = now
                        key_pressed_during_hold = False
                        if mode == "fn":
                            emit_json({"type": "fnDown", "message": None})
                    elif value == 0 and trigger_is_down:
                        trigger_is_down = False
                        duration = now - trigger_press_time
                        clean_tap = not key_pressed_during_hold and duration <= MAX_TAP_DURATION_SECONDS
                        if mode == "fn":
                            emit_json({"type": "fnUp", "message": None})
                        else:
                            handle_command_tap(now, clean_tap)
    finally:
        close_input_devices(handles)

    return 0


def main() -> int:
    if len(sys.argv) < 2:
        emit_json({"type": "error", "message": "No helper command was provided."})
        return 1

    command = sys.argv[1]

    if command == "permissions":
        if len(sys.argv) >= 3 and sys.argv[2] == "request":
            emit_json(asdict(request_permissions()))
        else:
            emit_json(asdict(build_permission_state()))
        return 0

    if command == "focus":
        emit_json(asdict(current_focus()))
        return 0

    if command == "paste":
        bundle_identifier = sys.argv[2] if len(sys.argv) >= 3 else None
        process_identifier = int(sys.argv[3]) if len(sys.argv) >= 4 and sys.argv[3].isdigit() else None
        atspi_focus_path = sys.argv[4] if len(sys.argv) >= 5 and sys.argv[4] else None
        app_name = sys.argv[5] if len(sys.argv) >= 6 and sys.argv[5] else None
        emit_json(
            asdict(
                OkState(
                    ok=paste_clipboard_contents(
                        bundle_identifier,
                        process_identifier,
                        atspi_focus_path,
                        app_name,
                    )
                )
            )
        )
        return 0

    if command == "listen":
        mode = sys.argv[2] if len(sys.argv) >= 3 else "right-cmd-double"
        if mode in {"ctrl-shift-space", "alt-space", "super-space"}:
            emit_json(
                {
                    "type": "error",
                    "message": f"{mode} is handled by the Electron app on Linux.",
                }
            )
            return 1
        return listen_for_trigger(mode)

    if command == "setup":
        emit_json(asdict(build_setup_state()))
        return 0

    if command == "paste-diagnose":
        emit_json(diagnose_paste())
        return 0

    emit_json({"type": "error", "message": "Unknown helper command."})
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
