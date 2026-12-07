// Isolated capability probe only. No product/runtime configuration changes or experimental flags.
#include <windows.h>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <wrl.h>
#include <string>
#include <iostream>
#include <iomanip>
#include "WebView2.h"
#include "WebView2Experimental.h"

using Microsoft::WRL::ComPtr;
using Microsoft::WRL::Callback;
static bool finished = false;
static ComPtr<ICoreWebView2Environment> environment;
static ComPtr<ICoreWebView2Controller> controller;
static ComPtr<ICoreWebView2> webview;
static void result(const char* phase, HRESULT value) {
    std::cout << phase << "=0x" << std::hex << std::setw(8) << std::setfill('0') << static_cast<unsigned long>(value) << std::dec << std::endl;
}

static void probe() {
    ComPtr<ICoreWebView2ExperimentalEnvironment12> textures;
    const auto query = environment.As(&textures); result("experimental_environment12", query);
    if (FAILED(query)) { finished = true; return; }
    UINT64 wanted = 0;
    const auto luidResult = textures->get_RenderAdapterLUID(&wanted); result("render_adapter_luid", luidResult);
    std::cout << "adapter=" << wanted << std::endl;
    ComPtr<IDXGIFactory1> factory;
    result("dxgi_factory", CreateDXGIFactory1(IID_PPV_ARGS(&factory)));
    ComPtr<IDXGIAdapter1> adapter;
    for (UINT index = 0; ; index++) {
        ComPtr<IDXGIAdapter1> candidate;
        if (factory->EnumAdapters1(index, &candidate) == DXGI_ERROR_NOT_FOUND) break;
        DXGI_ADAPTER_DESC1 description = {};
        candidate->GetDesc1(&description);
        const auto actual = (static_cast<UINT64>(static_cast<UINT32>(description.AdapterLuid.HighPart)) << 32) | description.AdapterLuid.LowPart;
        if (!wanted || actual == wanted) { adapter = candidate; break; }
    }
    ComPtr<ID3D11Device> device;
    const auto created = D3D11CreateDevice(adapter.Get(), adapter ? D3D_DRIVER_TYPE_UNKNOWN : D3D_DRIVER_TYPE_HARDWARE,
        nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION, &device, nullptr, nullptr);
    result("d3d11_device", created);
    if (SUCCEEDED(created)) {
        ComPtr<ICoreWebView2ExperimentalTextureStream> stream;
        result("create_texture_stream_without_flags", textures->CreateTextureStream(L"frame-capability-probe", device.Get(), &stream));
    }
    finished = true;
}

int wmain(int argc, wchar_t** argv) {
    if (argc != 3) return 2;
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    const auto loader = LoadLibraryW(argv[1]); if (!loader) { result("loader", HRESULT_FROM_WIN32(GetLastError())); return 3; }
    const auto create = reinterpret_cast<decltype(&CreateCoreWebView2EnvironmentWithOptions)>(GetProcAddress(loader, "CreateCoreWebView2EnvironmentWithOptions"));
    const auto parent = CreateWindowExW(WS_EX_TOOLWINDOW, L"STATIC", L"FRAME capability probe", WS_OVERLAPPEDWINDOW,
        -32000, -32000, 320, 180, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
    const auto started = create(nullptr, argv[2], nullptr, Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
        [parent](HRESULT status, ICoreWebView2Environment* created) -> HRESULT {
            result("environment", status);
            if (FAILED(status)) { finished = true; return S_OK; }
            environment = created;
            return environment->CreateCoreWebView2Controller(parent, Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                [](HRESULT status, ICoreWebView2Controller* created) -> HRESULT {
                    result("controller", status);
                    if (FAILED(status)) { finished = true; return S_OK; }
                    controller = created; controller->get_CoreWebView2(&webview);
                    RECT bounds = { 0, 0, 320, 180 }; controller->put_Bounds(bounds);
                    EventRegistrationToken token;
                    webview->add_NavigationCompleted(Callback<ICoreWebView2NavigationCompletedEventHandler>(
                        [](ICoreWebView2*, ICoreWebView2NavigationCompletedEventArgs*) -> HRESULT {
                            return webview->ExecuteScript(L"JSON.stringify({textureStream:typeof chrome.webview.getTextureStream,userAgent:navigator.userAgent})",
                                Callback<ICoreWebView2ExecuteScriptCompletedHandler>([](HRESULT status, LPCWSTR json) -> HRESULT {
                                    result("script", status); if (json) std::wcout << L"javascript=" << json << std::endl;
                                    probe(); return S_OK;
                                }).Get());
                        }).Get(), &token);
                    return webview->NavigateToString(L"<!doctype html><html><body>Capability probe</body></html>");
                }).Get());
        }).Get());
    result("start", started);
    const auto deadline = GetTickCount64() + 15000;
    while (!finished && GetTickCount64() < deadline) {
        MSG message;
        while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) { TranslateMessage(&message); DispatchMessageW(&message); }
        MsgWaitForMultipleObjects(0, nullptr, FALSE, 50, QS_ALLINPUT);
    }
    if (!finished) std::cout << "timeout=true" << std::endl;
    if (controller) controller->Close();
    webview.Reset(); controller.Reset(); environment.Reset();
    DestroyWindow(parent); CoUninitialize();
    return finished ? 0 : 4;
}
