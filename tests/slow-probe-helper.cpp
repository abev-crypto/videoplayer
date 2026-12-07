// Test-only FFprobe proxy: a named fixture deliberately waits so real Esc cancellation can be exercised.
#define _CRT_SECURE_NO_WARNINGS
#include <windows.h>
#include <process.h>
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>
int wmain(int argc, wchar_t** argv) {
    bool slow = false;
    for (int i = 1; i < argc; ++i) if (std::wstring(argv[i]).find(L"cancel-slow") != std::wstring::npos) slow = true;
    if (slow) {
        if (const auto log = _wgetenv(L"FRAME_SLOW_PROBE_LOG")) {
            std::ofstream output(std::filesystem::path(log), std::ios::app);
            output << GetCurrentProcessId() << '\n'; output.flush();
        }
        Sleep(30000);
    }
    const auto actual = _wgetenv(L"FRAME_REAL_FFPROBE");
    if (!actual) return 2;
    std::vector<const wchar_t*> forwarded{actual};
    for (int i = 1; i < argc; ++i) forwarded.push_back(argv[i]);
    forwarded.push_back(nullptr);
    return static_cast<int>(_wspawnv(_P_WAIT, actual, forwarded.data()));
}
