//! Reads the cover of a media session's current track: Windows hands it over
//! as a stream (the session's `Thumbnail`), and Windows' own image decoder
//! turns it into RGBA pixels, scaled so the shorter side is about 128 px and
//! colour-managed to sRGB. Call from a thread with COM initialised.

use windows::Graphics::Imaging::{
    BitmapAlphaMode, BitmapDecoder, BitmapInterpolationMode, BitmapPixelFormat, BitmapTransform,
    ColorManagementMode, ExifOrientationMode,
};
use windows::Media::Control::GlobalSystemMediaTransportControlsSession as Session;

/// A decoded cover: 8-bit RGBA rows, top to bottom.
pub struct Cover {
    pub width: usize,
    pub height: usize,
    pub rgba: Vec<u8>,
}

/// The decoded cover's shorter side: plenty for colours and for spotting
/// bars around a video still.
const SHORT_SIDE: f64 = 128.0;

/// The session's current cover, or `None` if it has none (yet) or it can't
/// be read or decoded.
pub fn read(session: &Session) -> Option<Cover> {
    let props = session.TryGetMediaPropertiesAsync().ok()?.join().ok()?;
    let stream = props.Thumbnail().ok()?.OpenReadAsync().ok()?.join().ok()?;
    let decoder = BitmapDecoder::CreateAsync(&stream).ok()?.join().ok()?;
    let (width, height) = (decoder.PixelWidth().ok()?, decoder.PixelHeight().ok()?);
    if width == 0 || height == 0 {
        return None;
    }
    let scale = (SHORT_SIDE / f64::from(width.min(height))).min(1.0);
    let scaled = |side: u32| ((f64::from(side) * scale).round() as u32).max(1);
    let (w, h) = (scaled(width), scaled(height));

    let transform = BitmapTransform::new().ok()?;
    transform.SetScaledWidth(w).ok()?;
    transform.SetScaledHeight(h).ok()?;
    transform
        .SetInterpolationMode(BitmapInterpolationMode::Fant)
        .ok()?;
    let pixels = decoder
        .GetPixelDataTransformedAsync(
            BitmapPixelFormat::Rgba8,
            BitmapAlphaMode::Ignore,
            &transform,
            ExifOrientationMode::IgnoreExifOrientation,
            ColorManagementMode::ColorManageToSRgb,
        )
        .ok()?
        .join()
        .ok()?
        .DetachPixelData()
        .ok()?
        .to_vec();
    let (width, height) = (w as usize, h as usize);
    (pixels.len() >= width * height * 4).then_some(Cover {
        width,
        height,
        rgba: pixels,
    })
}
