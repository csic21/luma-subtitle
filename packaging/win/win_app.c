// Windows-only glue linked into luma_subtitle.exe.
//
// luma_subtitle.exe is linked as a GUI subsystem binary (/SUBSYSTEM:WINDOWS) so that
// double-clicking it never opens a console window. A GUI subsystem process started from
// cmd.exe / PowerShell is not attached to that console, so CLI subcommands call
// luma_win_prepare_cli_console() first: if stdout is not already redirected to a pipe or
// file, attach to the parent console and point the standard handles at it.
//
// On non-Windows targets this file compiles to a no-op stub.

#include <stdint.h>

#if defined(_WIN32)
#include <windows.h>
#include <stdio.h>

static int luma_handle_usable(DWORD id) {
    HANDLE h = GetStdHandle(id);
    if (h == NULL || h == INVALID_HANDLE_VALUE) {
        return 0;
    }
    return GetFileType(h) != FILE_TYPE_UNKNOWN;
}

void luma_win_prepare_cli_console(void) {
    // Redirected output (pipe/file, e.g. CI, `> file`, `| more`) already works for GUI binaries.
    if (luma_handle_usable(STD_OUTPUT_HANDLE) || luma_handle_usable(STD_ERROR_HANDLE)) {
        return;
    }
    if (GetConsoleWindow() != NULL) {
        return;
    }
    if (!AttachConsole(ATTACH_PARENT_PROCESS)) {
        return; // started without a parent console (Explorer double-click): stay windowless
    }
    HANDLE out = CreateFileW(L"CONOUT$", GENERIC_READ | GENERIC_WRITE,
                             FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL);
    if (out != INVALID_HANDLE_VALUE) {
        SetStdHandle(STD_OUTPUT_HANDLE, out);
        SetStdHandle(STD_ERROR_HANDLE, out);
    }
    HANDLE in = CreateFileW(L"CONIN$", GENERIC_READ | GENERIC_WRITE,
                            FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL);
    if (in != INVALID_HANDLE_VALUE) {
        SetStdHandle(STD_INPUT_HANDLE, in);
    }
    FILE *f = NULL;
    (void)freopen_s(&f, "CONOUT$", "w", stdout);
    (void)freopen_s(&f, "CONOUT$", "w", stderr);
    (void)freopen_s(&f, "CONIN$", "r", stdin);
}
#else
void luma_win_prepare_cli_console(void) {}
#endif
