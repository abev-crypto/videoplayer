// Contained stable-API composition proof. No product source or runtime flags changed.
#include <windows.h>
#include <d3d11_1.h>
#include <dxgi.h>
#include <wrl.h>
#include <iostream>
#include <fstream>
#include <string>
#include <vector>
#include "WebView2.h"

using Microsoft::WRL::ComPtr;
using Microsoft::WRL::Callback;
static HWND host, picture;
static ComPtr<ICoreWebView2Environment> environment;
static ComPtr<ICoreWebView2Controller> controller;
static ComPtr<ICoreWebView2> webview;
static ComPtr<ID3D11Device> device;
static ComPtr<ID3D11DeviceContext> context;
static ComPtr<ID3D11DeviceContext1> context1;
static ComPtr<IDXGISwapChain> swapchain;
static ComPtr<ID3D11RenderTargetView> target;
static bool loaded = false, clicked = false;

static bool draw() {
    RECT size; GetClientRect(host, &size);
    if (size.right < 1 || size.bottom < 1) return false;
    SetWindowPos(picture, HWND_BOTTOM, 0, 0, size.right, size.bottom, SWP_NOACTIVATE);
    if (target) {
        context->OMSetRenderTargets(0, nullptr, nullptr);
        target.Reset();
        if (FAILED(swapchain->ResizeBuffers(0, size.right, size.bottom, DXGI_FORMAT_UNKNOWN, 0))) return false;
    }
    ComPtr<ID3D11Texture2D> back;
    if (FAILED(swapchain->GetBuffer(0, IID_PPV_ARGS(&back)))) return false;
    if (FAILED(device->CreateRenderTargetView(back.Get(), nullptr, &target))) return false;
    const float cyan[] = { 0, 1, 1, 1 }, magenta[] = { 1, 0, 1, 1 };
    context->ClearRenderTargetView(target.Get(), cyan);
    RECT patch = { size.right / 2, 0, size.right, size.bottom };
    context1->ClearView(target.Get(), magenta, &patch, 1);
    const auto result = swapchain->Present(1, 0);
    if (controller) controller->put_Bounds(size);
    return SUCCEEDED(result);
}

static LRESULT CALLBACK procedure(HWND window, UINT message, WPARAM wparam, LPARAM lparam) {
    if (message == WM_SIZE && swapchain) { draw(); return 0; }
    if (message == WM_CLOSE) { DestroyWindow(window); return 0; }
    if (message == WM_DESTROY) { PostQuitMessage(0); return 0; }
    return DefWindowProcW(window, message, wparam, lparam);
}

static void pump(DWORD milliseconds) {
    const auto deadline = GetTickCount64() + milliseconds;
    while (GetTickCount64() < deadline) {
        MSG message;
        while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) { TranslateMessage(&message); DispatchMessageW(&message); }
        MsgWaitForMultipleObjects(0, nullptr, FALSE, 10, QS_ALLINPUT);
    }
}

static bool capture(const wchar_t* path, bool resized) {
    RECT rectangle; GetClientRect(host, &rectangle);
    const int width = rectangle.right, height = rectangle.bottom;
    POINT origin = {}; ClientToScreen(host, &origin);
    const auto screen = GetDC(nullptr), memory = CreateCompatibleDC(screen);
    BITMAPINFO info = {}; info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    info.bmiHeader.biWidth = width; info.bmiHeader.biHeight = -height;
    info.bmiHeader.biPlanes = 1; info.bmiHeader.biBitCount = 32; info.bmiHeader.biCompression = BI_RGB;
    void* pixels = nullptr;
    const auto bitmap = CreateDIBSection(screen, &info, DIB_RGB_COLORS, &pixels, nullptr, 0);
    const auto previous = SelectObject(memory, bitmap);
    BitBlt(memory, 0, 0, width, height, screen, origin.x, origin.y, SRCCOPY | CAPTUREBLT);
    GdiFlush();
    auto pixel = [&](int x, int y) {
        const auto p = static_cast<unsigned char*>(pixels) + (y * width + x) * 4;
        std::cout << (resized ? "resized_" : "normal_") << "pixel_" << x << '_' << y << '=' << int(p[2]) << ',' << int(p[1]) << ',' << int(p[0]) << std::endl;
        return RGB(p[2], p[1], p[0]);
    };
    const auto left = pixel(width / 4, height - 90), right = pixel(width * 3 / 4, height - 90);
    const auto opaque = pixel(width - 30, 25), blend = pixel(60, 180);
    const bool good = GetRValue(left) < 12 && GetGValue(left) > 240 && GetBValue(left) > 240
        && GetRValue(right) > 240 && GetGValue(right) < 12 && GetBValue(right) > 240
        && GetRValue(opaque) > 240 && GetGValue(opaque) > 240 && GetBValue(opaque) > 240
        && GetRValue(blend) > 115 && GetRValue(blend) < 140 && GetGValue(blend) > 240 && GetBValue(blend) > 115 && GetBValue(blend) < 140;
    if (path) {
        BITMAPFILEHEADER header = {}; header.bfType = 0x4d42; header.bfOffBits = sizeof(header) + sizeof(info.bmiHeader);
        header.bfSize = header.bfOffBits + width * height * 4;
        std::ofstream file(path, std::ios::binary);
        file.write(reinterpret_cast<char*>(&header), sizeof(header));
        file.write(reinterpret_cast<char*>(&info.bmiHeader), sizeof(info.bmiHeader));
        file.write(static_cast<char*>(pixels), width * height * 4);
    }
    SelectObject(memory, previous); DeleteObject(bitmap); DeleteDC(memory); ReleaseDC(nullptr, screen);
    std::cout << (resized ? "resized" : "normal") << "_composited_pixels=" << good << std::endl;
    return good;
}

int wmain(int argc, wchar_t** argv) {
    if (argc != 4) return 2;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    WNDCLASSW type = {}; type.lpfnWndProc = procedure; type.hInstance = GetModuleHandleW(nullptr);
    type.lpszClassName = L"FRAMEStableUnderlayProbe"; type.hbrBackground = static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH));
    RegisterClassW(&type);
    host = CreateWindowW(type.lpszClassName, L"FRAME stable native underlay proof", WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
        120, 100, 960, 640, nullptr, nullptr, type.hInstance, nullptr);
    picture = CreateWindowW(L"STATIC", L"", WS_CHILD | WS_VISIBLE, 0, 0, 960, 640, host, nullptr, type.hInstance, nullptr);
    DXGI_SWAP_CHAIN_DESC description = {};
    description.BufferDesc.Format = DXGI_FORMAT_B8G8R8A8_UNORM; description.SampleDesc.Count = 1;
    description.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT; description.BufferCount = 2;
    description.OutputWindow = picture; description.Windowed = TRUE; description.SwapEffect = DXGI_SWAP_EFFECT_DISCARD;
    const auto graphics = D3D11CreateDeviceAndSwapChain(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr,
        D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION, &description, &swapchain, &device, nullptr, &context);
    if (FAILED(graphics) || FAILED(context.As(&context1))) return 3;
    draw();
    // The build runner hides its console; its STARTUPINFO show hint applies only
    // to the first ShowWindow call. Explicitly show the actual probe afterward.
    ShowWindow(host, SW_SHOW); ShowWindow(host, SW_SHOW);
    SetWindowPos(host, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
    UpdateWindow(host); SetForegroundWindow(host);
    std::cout << "visible=" << IsWindowVisible(host) << " foreground=" << (GetForegroundWindow() == host) << std::endl;
    const auto loader = LoadLibraryW(argv[1]); if (!loader) return 4;
    const auto create = reinterpret_cast<decltype(&CreateCoreWebView2EnvironmentWithOptions)>(GetProcAddress(loader, "CreateCoreWebView2EnvironmentWithOptions"));
    const auto started = create(nullptr, argv[2], nullptr, Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
        [](HRESULT result, ICoreWebView2Environment* value) -> HRESULT {
            if (FAILED(result)) return result;
            environment = value;
            return environment->CreateCoreWebView2Controller(host, Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                [](HRESULT result, ICoreWebView2Controller* value) -> HRESULT {
                    if (FAILED(result)) return result;
                    controller = value; controller->get_CoreWebView2(&webview);
                    ComPtr<ICoreWebView2Controller2> color;
                    controller.As(&color); color->put_DefaultBackgroundColor({0, 0, 0, 0});
                    RECT bounds; GetClientRect(host, &bounds); controller->put_Bounds(bounds);
                    EventRegistrationToken token;
                    webview->add_NavigationCompleted(Callback<ICoreWebView2NavigationCompletedEventHandler>(
                        [](ICoreWebView2*, ICoreWebView2NavigationCompletedEventArgs*) -> HRESULT { loaded = true; return S_OK; }).Get(), &token);
                    webview->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>(
                        [](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                            LPWSTR value = nullptr; args->TryGetWebMessageAsString(&value);
                            clicked = value && std::wstring(value) == L"clicked"; CoTaskMemFree(value); return S_OK;
                        }).Get(), &token);
                    return webview->NavigateToString(LR"HTML(<!doctype html><html><head><style>
                        html,body{margin:0;width:100%;height:100%;background:transparent;font:20px Segoe UI}
                        header{height:60px;background:white;padding:0 20px;display:flex;align-items:center}
                        aside{position:absolute;left:40px;top:140px;width:250px;height:100px;background:rgba(255,255,0,.5)}
                        button{position:absolute;left:40px;top:80px;width:200px;height:45px;font:18px Segoe UI}
                        .annotation{position:absolute;right:40px;top:180px;color:white;background:#111a;padding:12px;border:2px solid white}
                        </style></head><body><header>Stable WebView2 above a sibling D3D11 swapchain</header>
                        <button onclick="chrome.webview.postMessage('clicked');this.textContent='HTML input works'">Test HTML input</button>
                        <aside></aside><div class=annotation>HTML annotation above GPU content</div></body></html>)HTML");
                }).Get());
        }).Get());
    if (FAILED(started)) return 5;
    for (int i = 0; i < 150 && !loaded; i++) pump(100);
    if (!loaded) return 6;
    pump(1200); draw(); pump(500);
    bool good = capture(argv[3], false);
    POINT point = {140, 100}; ClientToScreen(host, &point); SetCursorPos(point.x, point.y);
    INPUT input[2] = {}; input[0].type = input[1].type = INPUT_MOUSE;
    input[0].mi.dwFlags = MOUSEEVENTF_LEFTDOWN; input[1].mi.dwFlags = MOUSEEVENTF_LEFTUP; SendInput(2, input, sizeof(INPUT));
    pump(500); std::cout << "html_pointer_input=" << clicked << std::endl; good &= clicked;
    SetWindowPos(host, nullptr, 120, 100, 1100, 740, SWP_NOZORDER); pump(700); draw(); pump(500);
    good &= capture(nullptr, true);
    controller->Close(); webview.Reset(); controller.Reset(); environment.Reset();
    DestroyWindow(host); CoUninitialize();
    std::cout << "standard_controller_d3d_underlay=" << (good ? "PASS" : "FAIL") << std::endl;
    return good ? 0 : 7;
}
