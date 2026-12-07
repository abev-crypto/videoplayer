// Independent, windowless libmpv -> D3D11 texture proof. The selected movie is read-only.
#define NOMINMAX
#include <windows.h>
#include <algorithm>
#include <d3d11.h>
#include <psapi.h>
#include <wrl.h>
#include <atomic>
#include <chrono>
#include <iostream>
#include <string>
#include <thread>
#include <vector>
#include <mpv/client.h>
#include <mpv/render.h>
#include <mpv/render_d3d11.h>

using Microsoft::WRL::ComPtr;
using Clock = std::chrono::steady_clock;
static HANDLE renderWake;
static void wake(void*) { SetEvent(renderWake); }
static std::string utf8(const wchar_t* value) {
    const auto size = WideCharToMultiByte(CP_UTF8, 0, value, -1, nullptr, 0, nullptr, nullptr);
    std::string text(size, '\0'); WideCharToMultiByte(CP_UTF8, 0, value, -1, text.data(), size, nullptr, nullptr); text.pop_back(); return text;
}
template<class T> static T load(HMODULE dll, const char* name) {
    const auto symbol = reinterpret_cast<T>(GetProcAddress(dll, name));
    if (!symbol) { std::cerr << "Missing export " << name << std::endl; ExitProcess(3); } return symbol;
}
int wmain(int argc, wchar_t** argv) {
    const auto processBegin = Clock::now();
    char playback[16] = {};
    const auto playbackSeconds = GetEnvironmentVariableA("FRAME_PROBE_PLAYBACK_SEC", playback, sizeof(playback)) ? std::min(5.0, std::max(0.0, atof(playback))) : 0.0;
    if (argc != 3) return 2;
    const auto library = LoadLibraryExW(argv[1], nullptr, LOAD_WITH_ALTERED_SEARCH_PATH);
    if (!library) { std::cerr << "LoadLibrary " << GetLastError() << std::endl; return 3; }
    const auto create = load<decltype(&mpv_create)>(library, "mpv_create");
    const auto initialize = load<decltype(&mpv_initialize)>(library, "mpv_initialize");
    const auto option = load<decltype(&mpv_set_option_string)>(library, "mpv_set_option_string");
    const auto command = load<decltype(&mpv_command_async)>(library, "mpv_command_async");
    const auto waitEvent = load<decltype(&mpv_wait_event)>(library, "mpv_wait_event");
    const auto logs = load<decltype(&mpv_request_log_messages)>(library, "mpv_request_log_messages");
    const auto property = load<decltype(&mpv_get_property_string)>(library, "mpv_get_property_string");
    const auto freeValue = load<decltype(&mpv_free)>(library, "mpv_free");
    const auto destroy = load<decltype(&mpv_terminate_destroy)>(library, "mpv_terminate_destroy");
    const auto renderCreate = load<decltype(&mpv_render_context_create)>(library, "mpv_render_context_create");
    const auto renderCallback = load<decltype(&mpv_render_context_set_update_callback)>(library, "mpv_render_context_set_update_callback");
    const auto renderUpdate = load<decltype(&mpv_render_context_update)>(library, "mpv_render_context_update");
    const auto renderInfo = load<decltype(&mpv_render_context_get_info)>(library, "mpv_render_context_get_info");
    const auto renderFrame = load<decltype(&mpv_render_context_render)>(library, "mpv_render_context_render");
    const auto renderFree = load<decltype(&mpv_render_context_free)>(library, "mpv_render_context_free");
    const auto mpv = create(); if (!mpv) return 4;
    for (const auto& pair : std::vector<std::pair<const char*, const char*>>{
        {"config", "no"}, {"load-scripts", "no"}, {"terminal", "no"}, {"vo", "libmpv"}, {"pause", "yes"},
        {"audio", "no"}, {"hwdec", "auto-safe"}, {"vd-lavc-threads", "4"}, {"cache", "no"},
        {"demuxer-max-bytes", "32MiB"}, {"demuxer-max-back-bytes", "0"}, {"demuxer-readahead-secs", "0"}}) {
        const auto result = option(mpv, pair.first, pair.second);
        if (result < 0) std::cerr << "option " << pair.first << '=' << result << std::endl;
    }
    char threads[16] = {};
    if (GetEnvironmentVariableA("FRAME_PROBE_THREADS", threads, sizeof(threads))) option(mpv, "vd-lavc-threads", threads);
    char slicing[4] = {};
    if (GetEnvironmentVariableA("FRAME_PROBE_SLICE", slicing, sizeof(slicing))) option(mpv, "vd-lavc-o", "thread_type=slice");
    if (playbackSeconds > 0) option(mpv, "pause", "no");
    if (initialize(mpv) < 0) return 5;
    logs(mpv, "info");
    ComPtr<ID3D11Device> device; ComPtr<ID3D11DeviceContext> context;
    D3D_FEATURE_LEVEL level;
    const auto deviceResult = D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
        nullptr, 0, D3D11_SDK_VERSION, &device, &level, &context);
    if (FAILED(deviceResult)) { std::cerr << "D3D11 create=" << std::hex << deviceResult << std::endl; return 6; }
    mpv_d3d11_init_params initialization = { device.Get() };
    mpv_render_param parameters[] = {
        {MPV_RENDER_PARAM_API_TYPE, const_cast<char*>(MPV_RENDER_API_TYPE_D3D11)},
        {MPV_RENDER_PARAM_D3D11_INIT_PARAMS, &initialization}, {MPV_RENDER_PARAM_INVALID, nullptr}
    };
    mpv_render_context* renderer = nullptr;
    const auto renderResult = renderCreate(&renderer, mpv, parameters);
    if (renderResult < 0) { std::cerr << "render create=" << renderResult << std::endl; return 7; }
    D3D11_TEXTURE2D_DESC description = {};
    description.Width = 1280; description.Height = 720; description.MipLevels = 1; description.ArraySize = 1;
    description.Format = DXGI_FORMAT_R16G16B16A16_FLOAT; description.SampleDesc.Count = 1;
    description.Usage = D3D11_USAGE_DEFAULT; description.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
    ComPtr<ID3D11Texture2D> texture;
    if (FAILED(device->CreateTexture2D(&description, nullptr, &texture))) return 8;
    renderWake = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    renderCallback(renderer, wake, nullptr);
    std::atomic<bool> stop = false, loaded = false;
    const auto source = utf8(argv[2]);
    std::cout << "engine_initialization_ms=" << std::chrono::duration<double, std::milli>(Clock::now() - processBegin).count() << std::endl;
    IO_COUNTERS ioBefore = {}; GetProcessIoCounters(GetCurrentProcess(), &ioBefore);
    const auto begin = Clock::now();
    std::thread control([&] {
        const char* loadFile[] = {"loadfile", source.c_str(), nullptr}; command(mpv, 1, loadFile);
        while (!stop.load()) {
            const auto event = waitEvent(mpv, .1);
            if (event->event_id == MPV_EVENT_FILE_LOADED) {
                loaded = true;
                std::cout << "file_loaded_ms=" << std::chrono::duration<double, std::milli>(Clock::now() - begin).count() << std::endl;
                for (const auto name : {"mpv-version", "video-codec", "video-params/pixelformat", "video-params/w", "video-params/h", "video-params/colormatrix", "video-params/primaries", "hwdec-current", "demuxer-cache-state"}) {
                    const auto value = property(mpv, name); if (value) { std::cout << name << '=' << value << std::endl; freeValue(value); }
                }
            }
            if (event->event_id == MPV_EVENT_LOG_MESSAGE) {
                const auto message = static_cast<mpv_event_log_message*>(event->data);
                std::cout << "mpv[" << message->prefix << "] " << message->text;
            }
        }
        for (const auto name : {"frame-drop-count", "decoder-frame-drop-count", "estimated-vf-fps", "time-pos", "video-params/pixelformat", "hwdec-current"}) {
            const auto value = property(mpv, name); if (value) { std::cout << name << '=' << value << std::endl; freeValue(value); }
        }
    });
    bool rendered = false;
    size_t frames = 0;
    Clock::time_point firstTexture;
    while (Clock::now() - begin < std::chrono::seconds(15)) {
        if (rendered && std::chrono::duration<double>(Clock::now() - firstTexture).count() >= playbackSeconds) break;
        if (WaitForSingleObject(renderWake, 500) != WAIT_OBJECT_0) continue;
        const auto flags = renderUpdate(renderer);
        if (!loaded || !(flags & MPV_RENDER_UPDATE_FRAME)) continue;
        mpv_render_frame_info info = {};
        renderInfo(renderer, {MPV_RENDER_PARAM_NEXT_FRAME_INFO, &info});
        if (!(info.flags & MPV_RENDER_FRAME_INFO_PRESENT)) continue;
        mpv_d3d11_fbo target = { texture.Get() };
        mpv_render_param renderParameters[] = {{MPV_RENDER_PARAM_D3D11_FBO, &target}, {MPV_RENDER_PARAM_INVALID, nullptr}};
        const auto result = renderFrame(renderer, renderParameters);
        if (result < 0) { std::cerr << "render frame=" << result << std::endl; break; }
        context->Flush();
        if (!(info.flags & MPV_RENDER_FRAME_INFO_REDRAW)) frames++;
        if (rendered) continue;
        firstTexture = Clock::now();
        std::cout << "first_gpu_texture_ms=" << std::chrono::duration<double, std::milli>(Clock::now() - begin).count() << std::endl;
        std::cout << "process_to_first_gpu_texture_ms=" << std::chrono::duration<double, std::milli>(Clock::now() - processBegin).count() << std::endl;
        std::cout << "render_target=1280x720 RGBA16F (D3D11 GPU texture, no CPU frame transfer)" << std::endl;
        IO_COUNTERS ioAfter = {}; GetProcessIoCounters(GetCurrentProcess(), &ioAfter);
        PROCESS_MEMORY_COUNTERS_EX memory = {}; memory.cb = sizeof(memory);
        GetProcessMemoryInfo(GetCurrentProcess(), reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&memory), sizeof(memory));
        std::cout << "process_read_bytes_until_first_texture=" << ioAfter.ReadTransferCount - ioBefore.ReadTransferCount << std::endl;
        std::cout << "process_private_bytes=" << memory.PrivateUsage << " peak_working_set_bytes=" << memory.PeakWorkingSetSize << std::endl;
        rendered = true;
    }
    if (playbackSeconds > 0 && rendered) {
        const auto elapsed = std::chrono::duration<double>(Clock::now() - firstTexture).count();
        std::cout << "continuous_seconds=" << elapsed << " fresh_gpu_frames=" << frames << " displayed_fps=" << (frames - 1) / elapsed << std::endl;
        IO_COUNTERS ioAfter = {}; GetProcessIoCounters(GetCurrentProcess(), &ioAfter);
        PROCESS_MEMORY_COUNTERS_EX memory = {}; memory.cb = sizeof(memory);
        GetProcessMemoryInfo(GetCurrentProcess(), reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&memory), sizeof(memory));
        std::cout << "continuous_process_read_bytes=" << ioAfter.ReadTransferCount - ioBefore.ReadTransferCount
            << " private_bytes=" << memory.PrivateUsage << " peak_working_set_bytes=" << memory.PeakWorkingSetSize << std::endl;
    }
    // One bounded readback validates that the GPU contains source picture pixels.
    if (rendered) {
        auto stagingDescription = description; stagingDescription.Usage = D3D11_USAGE_STAGING;
        stagingDescription.BindFlags = 0; stagingDescription.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        ComPtr<ID3D11Texture2D> staging;
        if (SUCCEEDED(device->CreateTexture2D(&stagingDescription, nullptr, &staging))) {
            context->CopyResource(staging.Get(), texture.Get());
            D3D11_MAPPED_SUBRESOURCE mapping = {};
            if (SUCCEEDED(context->Map(staging.Get(), 0, D3D11_MAP_READ, 0, &mapping))) {
                size_t nonBlack = 0;
                for (UINT row = 0; row < description.Height; row++) {
                    const auto pixels = reinterpret_cast<const unsigned short*>(static_cast<const char*>(mapping.pData) + row * mapping.RowPitch);
                    for (UINT column = 0; column < description.Width; column++)
                        if (pixels[column * 4] || pixels[column * 4 + 1] || pixels[column * 4 + 2]) nonBlack++;
                }
                context->Unmap(staging.Get(), 0); std::cout << "non_black_source_pixels=" << nonBlack << std::endl;
            }
        }
    }
    stop = true; control.join(); renderCallback(renderer, nullptr, nullptr);
    renderFree(renderer); destroy(mpv); CloseHandle(renderWake);
    return rendered ? 0 : 9;
}
