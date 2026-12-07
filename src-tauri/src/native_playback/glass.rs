//! Video-backed chrome is composed on the GPU beneath the WebView. The main
//! picture is drawn directly first; only bounded chrome rectangles are replaced.
use super::{
    composition::Parameters,
    render::{compile_shader, Picture},
    types::ResolvedScene,
};
use windows::{
    core::s,
    Win32::{
        Foundation::RECT,
        Graphics::{Direct3D::D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST, Direct3D11::*},
    },
};

const BLUR: &str = r#"
cbuffer Blur : register(b0) { float4 sampling; };
Texture2D picture : register(t0); SamplerState sampler0 : register(s0);
float4 pixel(float4 position : SV_POSITION) : SV_TARGET {
  float2 uv = position.xy * sampling.xy;
  float2 step = sampling.zw;
  float4 color = picture.Sample(sampler0, uv) * 0.2270270270;
  color += (picture.Sample(sampler0, uv + step * 1.3846153846) + picture.Sample(sampler0, uv - step * 1.3846153846)) * 0.3162162162;
  color += (picture.Sample(sampler0, uv + step * 3.2307692308) + picture.Sample(sampler0, uv - step * 3.2307692308)) * 0.0702702703;
  return color;
}
float4 copy(float4 position : SV_POSITION) : SV_TARGET { return picture.Sample(sampler0, position.xy * sampling.xy); }
"#;

pub(super) struct GlassPass {
    textures: [Picture; 2],
    targets: [ID3D11RenderTargetView; 2],
    blur: ID3D11PixelShader,
    copy: ID3D11PixelShader,
    constants: ID3D11Buffer,
    scissor: ID3D11RasterizerState,
    size: (u32, u32),
}
fn gpu(error: windows::core::Error) -> String {
    format!("The video-backed glass could not be rendered: {error}")
}
impl GlassPass {
    pub fn size(view: (u32, u32)) -> (u32, u32) {
        let factor = (0.25f64).min(1024. / view.0.max(view.1).max(1) as f64);
        (
            (view.0 as f64 * factor).ceil().max(1.) as u32,
            (view.1 as f64 * factor).ceil().max(1.) as u32,
        )
    }
    pub fn new(device: &ID3D11Device, view: (u32, u32)) -> Result<Self, String> {
        let size = Self::size(view);
        unsafe {
            let textures = [
                Picture::video(device, size.0, size.1)?,
                Picture::video(device, size.0, size.1)?,
            ];
            let mut first = None;
            let mut second = None;
            device
                .CreateRenderTargetView(&textures[0].texture, None, Some(&mut first))
                .map_err(gpu)?;
            device
                .CreateRenderTargetView(&textures[1].texture, None, Some(&mut second))
                .map_err(gpu)?;
            let mut blur = None;
            let mut copy = None;
            let mut constants = None;
            let mut scissor = None;
            device
                .CreatePixelShader(
                    &compile_shader(BLUR, s!("pixel"), s!("ps_4_0"))?,
                    None,
                    Some(&mut blur),
                )
                .map_err(gpu)?;
            device
                .CreatePixelShader(
                    &compile_shader(BLUR, s!("copy"), s!("ps_4_0"))?,
                    None,
                    Some(&mut copy),
                )
                .map_err(gpu)?;
            device
                .CreateBuffer(
                    &D3D11_BUFFER_DESC {
                        ByteWidth: 16,
                        Usage: D3D11_USAGE_DEFAULT,
                        BindFlags: D3D11_BIND_CONSTANT_BUFFER.0 as u32,
                        ..Default::default()
                    },
                    None,
                    Some(&mut constants),
                )
                .map_err(gpu)?;
            device
                .CreateRasterizerState(
                    &D3D11_RASTERIZER_DESC {
                        FillMode: D3D11_FILL_SOLID,
                        CullMode: D3D11_CULL_NONE,
                        ScissorEnable: true.into(),
                        DepthClipEnable: true.into(),
                        ..Default::default()
                    },
                    Some(&mut scissor),
                )
                .map_err(gpu)?;
            Ok(Self {
                textures,
                targets: [first.unwrap(), second.unwrap()],
                blur: blur.unwrap(),
                copy: copy.unwrap(),
                constants: constants.unwrap(),
                scissor: scissor.unwrap(),
                size,
            })
        }
    }
    pub fn matches(&self, view: (u32, u32)) -> bool {
        self.size == Self::size(view)
    }
    #[cfg(test)]
    pub fn bytes(&self) -> usize {
        self.textures.iter().map(Picture::bytes).sum()
    }
    #[allow(clippy::too_many_arguments)]
    pub fn draw(
        &self,
        context: &ID3D11DeviceContext,
        vertex: &ID3D11VertexShader,
        pixel: &ID3D11PixelShader,
        sampler: &ID3D11SamplerState,
        layout: &ID3D11Buffer,
        target: &ID3D11RenderTargetView,
        scene: &ResolvedScene,
        pictures: [Option<&Picture>; 4],
        view: (u32, u32),
    ) -> Result<(), String> {
        let glass = scene.glass.as_ref();
        let parameters =
            Parameters::from_scene(scene,pictures.map(|p|p.is_some()))
                .backdrop(self.size);
        unsafe {
            context.ClearState();
            context.IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            context.VSSetShader(vertex, None);
            context.PSSetSamplers(0, Some(&[Some(sampler.clone())]));
            context.UpdateSubresource(
                layout,
                0,
                None,
                (&parameters as *const Parameters).cast(),
                0,
                0,
            );
            context.PSSetShader(pixel, None);
            context.PSSetConstantBuffers(0, Some(&[Some(layout.clone())]));
            context.PSSetShaderResources(
                0,
                Some(&[pictures[0].map(|p|p.view.clone()),pictures[1].map(|p|p.view.clone()),None,pictures[2].map(|p|p.view.clone()),pictures[3].map(|p|p.view.clone())]),
            );
            context.OMSetRenderTargets(Some(&[Some(self.targets[0].clone())]), None);
            context.RSSetViewports(Some(&[D3D11_VIEWPORT {
                Width: self.size.0 as f32,
                Height: self.size.1 as f32,
                MaxDepth: 1.,
                ..Default::default()
            }]));
            context.Draw(3, 0);
            context.PSSetShaderResources(0, Some(&[None,None,None,None,None]));
            context.PSSetShader(&self.blur, None);
            context.PSSetConstantBuffers(0, Some(&[Some(self.constants.clone())]));
            let radius = (glass.map_or(16.,|glass|glass.radius) * scene.scale) as f32 / 3.230769;
            for (source, destination, horizontal) in [(0, 1, true), (1, 0, false)] {
                context.OMSetRenderTargets(Some(&[Some(self.targets[destination].clone())]), None);
                let sampling = [
                    1. / self.size.0 as f32,
                    1. / self.size.1 as f32,
                    if horizontal {
                        radius / view.0 as f32
                    } else {
                        0.
                    },
                    if horizontal {
                        0.
                    } else {
                        radius / view.1 as f32
                    },
                ];
                context.UpdateSubresource(&self.constants, 0, None, sampling.as_ptr().cast(), 0, 0);
                context.PSSetShaderResources(0, Some(&[Some(self.textures[source].view.clone())]));
                context.Draw(3, 0);
                context.PSSetShaderResources(0, Some(&[None]));
            }
            context.OMSetRenderTargets(Some(&[Some(target.clone())]), None);
            context.RSSetViewports(Some(&[D3D11_VIEWPORT {
                Width: view.0 as f32, Height: view.1 as f32, MaxDepth: 1., ..Default::default()
            }]));
            if scene.letterbox {
                let mut mask = Parameters::from_scene(scene,pictures.map(|p|p.is_some()));
                mask.transform[3]=1.;
                context.UpdateSubresource(layout,0,None,(&mask as *const Parameters).cast(),0,0);
                context.PSSetShader(pixel,None);
                context.PSSetConstantBuffers(0,Some(&[Some(layout.clone())]));
                context.PSSetShaderResources(0,Some(&[pictures[0].map(|picture|picture.view.clone()),pictures[1].map(|picture|picture.view.clone()),Some(self.textures[0].view.clone()),pictures[2].map(|p|p.view.clone()),pictures[3].map(|p|p.view.clone())]));
                context.Draw(3,0);
                context.PSSetShaderResources(0,Some(&[None,None,None,None,None]));
            }
            context.PSSetShader(&self.copy, None);
            let sampling = [1. / view.0 as f32, 1. / view.1 as f32, 0., 0.];
            context.UpdateSubresource(&self.constants, 0, None, sampling.as_ptr().cast(), 0, 0);
            context.PSSetShaderResources(0, Some(&[Some(self.textures[0].view.clone())]));
            context.RSSetViewports(Some(&[D3D11_VIEWPORT {
                Width: view.0 as f32,
                Height: view.1 as f32,
                MaxDepth: 1.,
                ..Default::default()
            }]));
            context.RSSetState(&self.scissor);
            for region in glass.into_iter().flat_map(|glass|&glass.regions) {
                let rect = RECT {
                    left: ((region.x - scene.viewport.x) * scene.scale)
                        .floor()
                        .max(0.) as i32,
                    top: ((region.y - scene.viewport.y) * scene.scale)
                        .floor()
                        .max(0.) as i32,
                    right: ((region.x + region.width - scene.viewport.x) * scene.scale)
                        .ceil()
                        .min(view.0 as f64) as i32,
                    bottom: ((region.y + region.height - scene.viewport.y) * scene.scale)
                        .ceil()
                        .min(view.1 as f64) as i32,
                };
                if rect.right > rect.left && rect.bottom > rect.top {
                    context.RSSetScissorRects(Some(&[rect]));
                    context.Draw(3, 0);
                }
            }
            context.PSSetShaderResources(0, Some(&[None]));
        }
        Ok(())
    }
}
