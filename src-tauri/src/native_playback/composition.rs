use super::types::{ComparisonMode, Rect, ResolvedScene, Slot};

/// Original comparisons keep one common source-resolution sampling pass. The
/// explicit bound is 4K-class (64MiB at eight bytes per source pixel).
pub(super) fn comparison_picture_size(source: (u32, u32), max_height: Option<u32>) -> (u32, u32) {
    let width = source.0.max(1) as f64;
    let height = source.1.max(1) as f64;
    let quality = max_height
        .filter(|h| *h > 0)
        .map_or(1., |h| h as f64 / height);
    let factor = (4096. / width.max(height))
        .min((8_388_608. / (width * height)).sqrt())
        .min(quality)
        .min(1.);
    (
        (width * factor).floor().max(1.) as u32,
        (height * factor).floor().max(1.) as u32,
    )
}

/// Layout is calculated in the existing viewport domain. This adapter only
/// converts its final CSS rectangles into child-surface physical coordinates.
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct Parameters {
    pub a: [f32; 4],
    pub clip_a: [f32; 4],
    pub b: [f32; 4],
    pub clip_b: [f32; 4],
    pub canvas: [f32; 4],
    pub options: [f32; 4],
    pub transform: [f32; 4],
    pub c:[f32;4],pub clip_c:[f32;4],pub d:[f32;4],pub clip_d:[f32;4],pub extra:[f32;4],
}
impl Parameters {
    pub fn from_scene<const N:usize>(scene: &ResolvedScene, available: [bool; N]) -> Self {
        let available:[bool;4]=std::array::from_fn(|i|available.get(i).copied().unwrap_or(false));
        let rect = |r: Rect| {
            [
                ((r.x - scene.viewport.x) * scene.scale) as f32,
                ((r.y - scene.viewport.y) * scene.scale) as f32,
                (r.width * scene.scale) as f32,
                (r.height * scene.scale) as f32,
            ]
        };
        let mut result = Self {
            canvas: [
                (scene.viewport.width * scene.scale) as f32,
                (scene.viewport.height * scene.scale) as f32,
                available[0] as u8 as f32,
                available[1] as u8 as f32,
            ],
            options: [
                match scene.mode {
                    ComparisonMode::Single => 0.,
                    ComparisonMode::Split => 1.,
                    ComparisonMode::Overlay => 2.,
                    ComparisonMode::Wipe => 3.,
                    ComparisonMode::Difference => 4.,
                },
                scene.opacity as f32,
                scene.wipe as f32,
                scene.solo.map_or(0., |slot| slot.index() as f32 + 1.),
            ],
            transform: [scene.flip_x as u8 as f32, 0., scene.monochrome as u8 as f32, 0.],
            extra:[available[2] as u8 as f32,available[3] as u8 as f32,0.,0.],
            ..Self::default()
        };
        for plane in &scene.planes {
            match plane.slot {
                Slot::Primary => {
                    result.a = rect(plane.image_rect);
                    result.clip_a = rect(plane.clip_rect);
                }
                Slot::Tertiary=>{result.c=rect(plane.image_rect);result.clip_c=rect(plane.clip_rect);}
                Slot::Quaternary=>{result.d=rect(plane.image_rect);result.clip_d=rect(plane.clip_rect);}
                Slot::Secondary => {
                    result.b = rect(plane.image_rect);
                    result.clip_b = rect(plane.clip_rect);
                }
            }
        }
        result
    }
    pub fn backdrop(mut self, size: (u32, u32)) -> Self {
        let sx = size.0 as f32 / self.canvas[0].max(1.);
        let sy = size.1 as f32 / self.canvas[1].max(1.);
        for rect in [&mut self.a, &mut self.clip_a, &mut self.b, &mut self.clip_b,&mut self.c,&mut self.clip_c,&mut self.d,&mut self.clip_d] {
            rect[0] *= sx;
            rect[1] *= sy;
            rect[2] *= sx;
            rect[3] *= sy;
        }
        self.canvas[0] = size.0 as f32;
        self.canvas[1] = size.1 as f32;
        self.transform[1] = 1.;
        self
    }
}

pub const SHADER: &str = r#"
cbuffer Layout : register(b0) { float4 imageA; float4 clipA; float4 imageB; float4 clipB; float4 canvas; float4 options; float4 transform; float4 imageC;float4 clipC;float4 imageD;float4 clipD;float4 extra; };
Texture2D pictureA : register(t0); Texture2D pictureB : register(t1); Texture2D blurredBackdrop : register(t2); Texture2D pictureC : register(t3);Texture2D pictureD : register(t4);SamplerState linearSampler : register(s0);
float4 vertex(uint id : SV_VertexID) : SV_POSITION {
    float2 uv = float2((id << 1) & 2, id & 2);
    return float4(uv * float2(2, -2) + float2(-1, 1), 0, 1);
}
bool contains(float2 p, float4 r) { return r.z > 0 && r.w > 0 && all(p >= r.xy) && all(p < r.xy + r.zw); }
float3 background() { return float3(0.02745098, 0.03137255, 0.03529412); }
float4 plane(float2 p, float4 image, float4 clip, Texture2D source, bool enabled) {
    if (!enabled || image.z <= 0 || image.w <= 0 || (transform.y == 0 && (!contains(p, clip) || !contains(p, image)))) return float4(background(), 0);
    float2 uv = (p - image.xy) / image.zw;
    if (transform.x != 0) uv.x = 1 - uv.x;
    float4 color = source.Sample(linearSampler, uv);
    // mpv float and WIC16-bit UNORM textures share display-encoded,
    // premultiplied RGBA. Flatten once against the same picture background.
    return float4(color.rgb + background() * (1 - saturate(color.a)), 1);
}
float4 pixel(float4 position : SV_POSITION) : SV_TARGET {
    float2 p = position.xy;
    float4 a = plane(p, imageA, clipA, pictureA, canvas.z != 0);
    float4 b = plane(p, imageB, clipB, pictureB, canvas.w != 0);
    float4 c = plane(p,imageC,clipC,pictureC,extra.x != 0);
    float4 d = plane(p,imageD,clipD,pictureD,extra.y != 0);
    if(canvas.w==0) b=extra.x!=0?c:d;
    float3 rgb = a.rgb;
    bool covered = a.a > 0;
    if (options.w == 1) { rgb = a.rgb; covered = a.a > 0; }
    else if (options.w == 2) { rgb = b.rgb; covered = b.a > 0; }
    else if (options.w == 3) {rgb=c.rgb;covered=c.a>0;}
    else if (options.w == 4) {rgb=d.rgb;covered=d.a>0;}
    else if (options.x == 1) {
        float2 da = max(max(clipA.xy - p, p - clipA.xy - clipA.zw), 0);
        float2 db = max(max(clipB.xy - p, p - clipB.xy - clipB.zw), 0);
        bool useB = transform.y == 0 || contains(p, clipB) || (!contains(p, clipA) && dot(db,db) < dot(da,da));
        rgb = canvas.w != 0 && useB && (b.a > 0 || contains(p, clipB)) ? b.rgb : a.rgb;
        covered = canvas.w != 0 && useB && contains(p, clipB) ? b.a > 0 : a.a > 0;
        float nearest=(canvas.w!=0&&useB)?dot(db,db):dot(da,da);
        float2 dc=max(max(clipC.xy-p,p-clipC.xy-clipC.zw),0);
        if(extra.x!=0 && (contains(p,clipC)||(transform.y!=0&&dot(dc,dc)<nearest))){rgb=c.rgb;covered=c.a>0;nearest=dot(dc,dc);}
        float2 dd=max(max(clipD.xy-p,p-clipD.xy-clipD.zw),0);
        if(extra.y!=0 && (contains(p,clipD)||(transform.y!=0&&dot(dd,dd)<nearest))){rgb=d.rgb;covered=d.a>0;}
    }
    else if (options.x == 2) { rgb = b.a > 0 ? lerp(a.rgb, b.rgb, options.y) : a.rgb; covered = a.a > 0 || (b.a > 0 && options.y > 0); }
    else if (options.x == 3) { bool useB = p.x < canvas.x * options.z && b.a > 0; rgb = useB ? b.rgb : a.rgb; covered = useB || a.a > 0; }
    else if (options.x == 4) { rgb = b.a > 0 ? abs(a.rgb - b.rgb) : a.rgb; covered = a.a > 0 || b.a > 0; }
    // The extra pass can only write empty viewport pixels. Source pixels,
    // including transparent PNG/video pixels already flattened above, survive.
    if (transform.w != 0) {
        if (covered || (!contains(p,clipA) && !contains(p,clipB) && !contains(p,clipC) && !contains(p,clipD))) discard;
        rgb = lerp(background(), blurredBackdrop.Sample(linearSampler,p / canvas.xy).rgb,0.28);
    }
    if (transform.z != 0) rgb = dot(rgb, float3(0.2126,0.7152,0.0722)).xxx;
    return float4(saturate(rgb), 1);
}
"#;

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn original_comparison_preserves_4k_and_bounds_larger_preview() {
        assert_eq!(comparison_picture_size((3840, 2160), None), (3840, 2160));
        assert_eq!(
            comparison_picture_size((3840, 2160), Some(720)),
            (1280, 720)
        );
        let (w, h) = comparison_picture_size((16000, 9000), None);
        assert!(w <= 4096 && h <= 4096 && w as u64 * h as u64 <= 8_388_608);
    }
    #[test]
    fn converts_css_origin_and_scale_once() {
        let rect = Rect {
            x: 10.,
            y: 40.,
            width: 200.,
            height: 100.,
        };
        let scene = ResolvedScene {
            scene_id: 1,
            viewport: rect,
            scale: 1.5,
            planes: vec![super::super::types::ResolvedPlane {
                slot: Slot::Primary,
                request_id: 1,
                image_rect: Rect {
                    x: 30.,
                    y: 50.,
                    width: 160.,
                    height: 80.,
                },
                clip_rect: rect,
                image_path: None,
                max_height: None,
            }],
            mode: ComparisonMode::Difference,
            opacity: 0.25,
            wipe: 0.4,
            flip_x: false, monochrome:false, letterbox:false, solo: None,
            glass: None,
        };
        let p = Parameters::from_scene(&scene, [true, false]);
        assert_eq!(p.a, [30., 15., 240., 120.]);
        assert_eq!(p.clip_a, [0., 0., 300., 150.]);
        assert_eq!(p.canvas, [300., 150., 1., 0.]);
        assert_eq!(p.options[0], 4.);
    }
}
