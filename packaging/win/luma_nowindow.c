// luma-nowindow.exe: GUI-subsystem helper that runs console programs without a console window.
//
// luma_subtitle.exe is a GUI subsystem binary. When it starts a console program (curl, ffmpeg,
// whisper-cli, gzip, tinyasr-cli, powershell) Windows would allocate a new console window for
// that child. Blood's process API cannot pass CREATE_NO_WINDOW, so on Windows the app runs
// those children through this helper instead:
//
//   luma-nowindow.exe [--cwd DIR] -- <program> [args...]
//       Runs <program> with CREATE_NO_WINDOW, inheriting this helper's stdin/stdout/stderr
//       (which the Blood parent connected to pipes), waits, and exits with the child's code.
//
//   luma-nowindow.exe --update <pid> <setup.exe> <install-dir> <relaunch.exe> <log>
//       Waits for <pid> (the running app) to exit, runs the NSIS installer silently
//       (/S /D=<install-dir>), then relaunches the installed app. No window is shown.
//
// Built as a GUI subsystem binary, so the helper itself never shows a console either.

#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <wchar.h>
#include <stdlib.h>
#include <stdio.h>

static void append_quoted(wchar_t **buf, size_t *len, size_t *cap, const wchar_t *arg) {
    size_t need = wcslen(arg) * 2 + 4;
    if (*len + need + 1 > *cap) {
        size_t ncap = (*cap + need + 1) * 2;
        wchar_t *nb = (wchar_t *)realloc(*buf, ncap * sizeof(wchar_t));
        if (!nb) ExitProcess(125);
        *buf = nb;
        *cap = ncap;
    }
    wchar_t *b = *buf;
    size_t n = *len;
    int quote = arg[0] == L'\0' || wcspbrk(arg, L" \t\n\v\"") != NULL;
    if (quote) b[n++] = L'"';
    for (const wchar_t *p = arg;; p++) {
        size_t slashes = 0;
        while (*p == L'\\') { slashes++; p++; }
        if (*p == L'\0') {
            for (size_t i = 0; i < (quote ? slashes * 2 : slashes); i++) b[n++] = L'\\';
            break;
        } else if (*p == L'"') {
            for (size_t i = 0; i < slashes * 2 + 1; i++) b[n++] = L'\\';
            b[n++] = L'"';
        } else {
            for (size_t i = 0; i < slashes; i++) b[n++] = L'\\';
            b[n++] = *p;
        }
    }
    if (quote) b[n++] = L'"';
    b[n] = L'\0';
    *len = n;
}

static wchar_t *build_cmdline(int argc, wchar_t **argv, int start) {
    size_t cap = 256, len = 0;
    wchar_t *buf = (wchar_t *)calloc(cap, sizeof(wchar_t));
    if (!buf) ExitProcess(125);
    for (int i = start; i < argc; i++) {
        if (i > start) {
            if (len + 2 > cap) { cap *= 2; buf = (wchar_t *)realloc(buf, cap * sizeof(wchar_t)); if (!buf) ExitProcess(125); }
            buf[len++] = L' ';
            buf[len] = L'\0';
        }
        append_quoted(&buf, &len, &cap, argv[i]);
    }
    return buf;
}

static void log_line(const wchar_t *log, const wchar_t *msg) {
    if (!log || !log[0]) return;
    HANDLE h = CreateFileW(log, FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (h == INVALID_HANDLE_VALUE) return;
    char utf8[2048];
    int n = WideCharToMultiByte(CP_UTF8, 0, msg, -1, utf8, (int)sizeof(utf8) - 2, NULL, NULL);
    if (n > 0) {
        DWORD written = 0;
        WriteFile(h, utf8, (DWORD)(n - 1), &written, NULL);
        WriteFile(h, "\r\n", 2, &written, NULL);
    }
    CloseHandle(h);
}

static int run_update(const wchar_t *pid_s, const wchar_t *setup, const wchar_t *dir, const wchar_t *relaunch, const wchar_t *log) {
    DWORD pid = (DWORD)wcstoul(pid_s, NULL, 10);
    wchar_t msg[2048];
    _snwprintf(msg, 2048, L"luma update: waiting for pid %lu", (unsigned long)pid);
    log_line(log, msg);
    if (pid != 0) {
        HANDLE proc = OpenProcess(SYNCHRONIZE, FALSE, pid);
        if (proc) {
            WaitForSingleObject(proc, 120000);
            CloseHandle(proc);
        }
    }
    Sleep(500);

    // NSIS: /S silent, /D=<dir> must be last and unquoted.
    size_t cap = wcslen(setup) + wcslen(dir) + 32;
    wchar_t *cmd = (wchar_t *)calloc(cap, sizeof(wchar_t));
    if (!cmd) return 125;
    _snwprintf(cmd, cap, L"\"%ls\" /S /D=%ls", setup, dir);
    STARTUPINFOW si;
    PROCESS_INFORMATION pi;
    ZeroMemory(&si, sizeof(si));
    ZeroMemory(&pi, sizeof(pi));
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    DWORD code = 1;
    if (CreateProcessW(setup, cmd, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, NULL, &si, &pi)) {
        WaitForSingleObject(pi.hProcess, INFINITE);
        GetExitCodeProcess(pi.hProcess, &code);
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
    } else {
        code = 127;
    }
    _snwprintf(msg, 2048, L"luma update: installer exit code %lu", (unsigned long)code);
    log_line(log, msg);
    free(cmd);

    if (GetFileAttributesW(relaunch) != INVALID_FILE_ATTRIBUTES) {
        ZeroMemory(&si, sizeof(si));
        ZeroMemory(&pi, sizeof(pi));
        si.cb = sizeof(si);
        wchar_t *rcmd = (wchar_t *)calloc(wcslen(relaunch) + 4, sizeof(wchar_t));
        if (rcmd) {
            _snwprintf(rcmd, wcslen(relaunch) + 4, L"\"%ls\"", relaunch);
            if (CreateProcessW(relaunch, rcmd, NULL, NULL, FALSE, DETACHED_PROCESS, NULL, dir, &si, &pi)) {
                CloseHandle(pi.hThread);
                CloseHandle(pi.hProcess);
                log_line(log, L"luma update: relaunched app");
            } else {
                log_line(log, L"luma update: relaunch failed");
            }
            free(rcmd);
        }
    } else {
        log_line(log, L"luma update: relaunch target missing");
    }
    return (int)code;
}

int WINAPI WinMain(HINSTANCE inst, HINSTANCE prev, LPSTR cmdline, int show) {
    (void)inst; (void)prev; (void)cmdline; (void)show;
    int argc = 0;
    wchar_t **argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (!argv || argc < 2) return 124;

    if (wcscmp(argv[1], L"--update") == 0) {
        if (argc < 7) return 124;
        return run_update(argv[2], argv[3], argv[4], argv[5], argv[6]);
    }

    const wchar_t *cwd = NULL;
    int i = 1;
    if (wcscmp(argv[i], L"--cwd") == 0 && i + 2 < argc) {
        cwd = argv[i + 1];
        i += 2;
    }
    if (i < argc && wcscmp(argv[i], L"--") == 0) i++;
    if (i >= argc) return 124;

    wchar_t *child_cmd = build_cmdline(argc, argv, i);

    STARTUPINFOW si;
    PROCESS_INFORMATION pi;
    ZeroMemory(&si, sizeof(si));
    ZeroMemory(&pi, sizeof(pi));
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    si.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
    si.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
    si.hStdError = GetStdHandle(STD_ERROR_HANDLE);
    // Make sure the inherited standard handles are inheritable.
    HANDLE hs[3] = { si.hStdInput, si.hStdOutput, si.hStdError };
    for (int k = 0; k < 3; k++) {
        if (hs[k] && hs[k] != INVALID_HANDLE_VALUE) SetHandleInformation(hs[k], HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
    }

    HANDLE job = CreateJobObjectW(NULL, NULL);
    if (job) {
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION jeli;
        ZeroMemory(&jeli, sizeof(jeli));
        jeli.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(job, JobObjectExtendedLimitInformation, &jeli, sizeof(jeli));
    }

    if (!CreateProcessW(NULL, child_cmd, NULL, NULL, TRUE, CREATE_NO_WINDOW, NULL,
                        (cwd && cwd[0]) ? cwd : NULL, &si, &pi)) {
        if (job) CloseHandle(job);
        // Bare program names are resolved on PATH by CreateProcessW when lpApplicationName is NULL.
        return 127;
    }
    if (job) {
        AssignProcessToJobObject(job, pi.hProcess);
    }
    WaitForSingleObject(pi.hProcess, INFINITE);
    DWORD code = 1;
    GetExitCodeProcess(pi.hProcess, &code);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    if (job) CloseHandle(job);
    return (int)code;
}
