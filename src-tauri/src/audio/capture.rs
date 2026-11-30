//! Reads what Windows is playing on the default output device (WASAPI
//! loopback, shared mode), as interleaved stereo f32, each packet stamped
//! with the time its first frame was played (Unix ms). Nothing is stored:
//! packets go straight to the feature extractor and are dropped.
//!
//! Needs COM initialised on the calling thread.

use std::time::{SystemTime, UNIX_EPOCH};

use windows::Win32::Media::Audio::{
    AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK,
    IAudioCaptureClient, IAudioClient, IMMDeviceEnumerator, MMDeviceEnumerator, WAVEFORMATEX,
    WAVEFORMATEXTENSIBLE, eConsole, eRender,
};
use windows::Win32::System::Com::{CLSCTX_ALL, CoCreateInstance, CoTaskMemFree};
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};
use windows::core::GUID;

const WAVE_FORMAT_PCM: u16 = 1;
const WAVE_FORMAT_IEEE_FLOAT: u16 = 3;
const WAVE_FORMAT_EXTENSIBLE: u16 = 0xFFFE;
const SUBTYPE_PCM: GUID = GUID::from_u128(0x00000001_0000_0010_8000_00aa00389b71);
const SUBTYPE_FLOAT: GUID = GUID::from_u128(0x00000003_0000_0010_8000_00aa00389b71);
/// The shared buffer WASAPI keeps for us: 200 ms, in 100-ns units.
const BUFFER_100NS: i64 = 2_000_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Sample {
    F32,
    I16,
    I32,
}

pub struct Capture {
    client: IAudioClient,
    capture: IAudioCaptureClient,
    pub sample_rate: u32,
    channels: usize,
    sample: Sample,
    qpc_per_second: i64,
    stereo: Vec<f32>,
}

impl Capture {
    /// Opens the default output device for loopback capture and starts it.
    pub fn open() -> windows::core::Result<Self> {
        // SAFETY: COM calls on a COM-initialised thread; the mix format is
        // freed exactly once, after Initialize has copied it.
        unsafe {
            let devices: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let device = devices.GetDefaultAudioEndpoint(eRender, eConsole)?;
            let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
            let format = client.GetMixFormat()?;
            let parsed = parse_format(format);
            let init = client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK,
                BUFFER_100NS,
                0,
                format,
                None,
            );
            let (sample_rate, channels) = ((*format).nSamplesPerSec, (*format).nChannels as usize);
            CoTaskMemFree(Some(format as *const _));
            init?;
            let sample = parsed.ok_or_else(|| {
                windows::core::Error::new(
                    windows::core::HRESULT(0x8889_0008u32 as i32),
                    "unsupported mix format",
                )
            })?;
            let capture: IAudioCaptureClient = client.GetService()?;
            client.Start()?;
            let mut frequency = 0i64;
            QueryPerformanceFrequency(&mut frequency)?;
            Ok(Self {
                client,
                capture,
                sample_rate,
                channels: channels.max(1),
                sample,
                qpc_per_second: frequency.max(1),
                stereo: Vec::new(),
            })
        }
    }

    /// Hands every waiting packet to `sink(stereo, first_frame_unix_ms)`.
    pub fn read(&mut self, mut sink: impl FnMut(&[f32], f64)) -> windows::core::Result<()> {
        // SAFETY: the buffer from GetBuffer is valid for `frames` frames of
        // the mix format until ReleaseBuffer, and is only read in between.
        unsafe {
            loop {
                let waiting = self.capture.GetNextPacketSize()?;
                if waiting == 0 {
                    return Ok(());
                }
                let mut data = std::ptr::null_mut();
                let mut frames = 0u32;
                let mut flags = 0u32;
                let mut qpc_100ns = 0u64;
                self.capture.GetBuffer(
                    &mut data,
                    &mut frames,
                    &mut flags,
                    None,
                    Some(&mut qpc_100ns),
                )?;
                let silent = flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32) != 0;
                self.fill_stereo(data, frames as usize, silent);
                let first_unix_ms = self.unix_ms_of(qpc_100ns);
                self.capture.ReleaseBuffer(frames)?;
                sink(&self.stereo, first_unix_ms);
            }
        }
    }

    unsafe fn fill_stereo(&mut self, data: *const u8, frames: usize, silent: bool) {
        self.stereo.clear();
        self.stereo.resize(frames * 2, 0.0);
        if silent || data.is_null() {
            return;
        }
        let ch = self.channels;
        let read = |i: usize| -> f32 {
            // SAFETY: i < frames * channels, within the packet.
            unsafe {
                match self.sample {
                    Sample::F32 => (data as *const f32).add(i).read_unaligned(),
                    Sample::I16 => (data as *const i16).add(i).read_unaligned() as f32 / 32_768.0,
                    Sample::I32 => {
                        (data as *const i32).add(i).read_unaligned() as f32 / 2_147_483_648.0
                    }
                }
            }
        };
        for f in 0..frames {
            let left = read(f * ch);
            let right = if ch > 1 { read(f * ch + 1) } else { left };
            self.stereo[f * 2] = left;
            self.stereo[f * 2 + 1] = right;
        }
    }

    /// Converts a QPC time (100-ns units) to Unix milliseconds.
    fn unix_ms_of(&self, qpc_100ns: u64) -> f64 {
        let mut ticks = 0i64;
        // SAFETY: plain Win32 call.
        let _ = unsafe { QueryPerformanceCounter(&mut ticks) };
        let now_100ns = ticks as i128 * 10_000_000 / self.qpc_per_second as i128;
        let age_ms = (now_100ns - qpc_100ns as i128) as f64 / 10_000.0;
        let now_unix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs_f64() * 1000.0)
            .unwrap_or(0.0);
        now_unix - age_ms
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        // SAFETY: stopping a started client is always allowed.
        unsafe {
            let _ = self.client.Stop();
        }
    }
}

/// Which sample type the shared-mode mix format uses (usually 32-bit float).
unsafe fn parse_format(format: *const WAVEFORMATEX) -> Option<Sample> {
    // SAFETY: `format` comes from GetMixFormat; the extensible part exists
    // when the tag says so. The struct is packed, so read it unaligned.
    unsafe {
        let base = format.read_unaligned();
        let (tag, bits) = (base.wFormatTag, base.wBitsPerSample);
        let kind = if tag == WAVE_FORMAT_EXTENSIBLE {
            let ext = (format as *const WAVEFORMATEXTENSIBLE).read_unaligned();
            let sub = ext.SubFormat;
            if sub == SUBTYPE_FLOAT {
                WAVE_FORMAT_IEEE_FLOAT
            } else if sub == SUBTYPE_PCM {
                WAVE_FORMAT_PCM
            } else {
                0
            }
        } else {
            tag
        };
        match (kind, bits) {
            (WAVE_FORMAT_IEEE_FLOAT, 32) => Some(Sample::F32),
            (WAVE_FORMAT_PCM, 16) => Some(Sample::I16),
            (WAVE_FORMAT_PCM, 32) => Some(Sample::I32),
            _ => None,
        }
    }
}
