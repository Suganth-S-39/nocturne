//! Windows' Global System Media Transport Controls (GSMTC), wrapped for the
//! media thread: connect, list sessions, subscribe to their change events,
//! and read a session into a plain [`Reading`].
//!
//! Call only from a thread with COM initialised (multithreaded apartment).
//! Event handlers run on Windows thread-pool threads, so they should do no
//! more than notify the media thread.

use std::sync::Arc;

use windows::Foundation::{TimeSpan, TypedEventHandler};
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session,
    GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionMediaProperties as MediaProps,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    GlobalSystemMediaTransportControlsSessionTimelineProperties as Timeline,
    MediaPropertiesChangedEventArgs, PlaybackInfoChangedEventArgs, SessionsChangedEventArgs,
    TimelinePropertiesChangedEventArgs,
};
use windows::core::{HSTRING, Result};

use super::winrt_time::{datetime_to_unix_ms, timespan_to_ms};
use super::{PlayerStatus, Reading};

pub struct Gsmtc {
    manager: Manager,
    sessions_token: i64,
}

impl Gsmtc {
    /// Connects to the session manager; `on_sessions_changed` runs whenever
    /// an app opens or closes a media session.
    pub fn connect(on_sessions_changed: impl Fn() + Send + 'static) -> Result<Self> {
        let manager = Manager::RequestAsync()?.join()?;
        let sessions_token = manager.SessionsChanged(&TypedEventHandler::<
            Manager,
            SessionsChangedEventArgs,
        >::new(move |_, _| {
            on_sessions_changed();
            Ok(())
        }))?;
        Ok(Gsmtc {
            manager,
            sessions_token,
        })
    }

    /// All current sessions with their app ids (AUMIDs).
    pub fn sessions(&self) -> Vec<(String, Session)> {
        let Ok(sessions) = self.manager.GetSessions() else {
            return Vec::new();
        };
        (0..sessions.Size().unwrap_or(0))
            .filter_map(|i| sessions.GetAt(i).ok())
            .filter_map(|session| {
                let aumid = session.SourceAppUserModelId().ok()?.to_string();
                Some((aumid, session))
            })
            .collect()
    }
}

impl Drop for Gsmtc {
    fn drop(&mut self) {
        let _ = self.manager.RemoveSessionsChanged(self.sessions_token);
    }
}

/// The three change events of one session; removed again on drop.
pub struct Subscription {
    session: Session,
    media: i64,
    playback: i64,
    timeline: i64,
}

impl Subscription {
    pub fn new(session: &Session, notify: impl Fn() + Send + Sync + 'static) -> Result<Self> {
        let notify = Arc::new(notify);
        let (n1, n2, n3) = (notify.clone(), notify.clone(), notify);
        Ok(Subscription {
            session: session.clone(),
            media: session.MediaPropertiesChanged(&TypedEventHandler::<
                Session,
                MediaPropertiesChangedEventArgs,
            >::new(move |_, _| {
                n1();
                Ok(())
            }))?,
            playback: session.PlaybackInfoChanged(&TypedEventHandler::<
                Session,
                PlaybackInfoChangedEventArgs,
            >::new(move |_, _| {
                n2();
                Ok(())
            }))?,
            timeline: session.TimelinePropertiesChanged(&TypedEventHandler::<
                Session,
                TimelinePropertiesChangedEventArgs,
            >::new(move |_, _| {
                n3();
                Ok(())
            }))?,
        })
    }
}

impl Drop for Subscription {
    fn drop(&mut self) {
        let _ = self.session.RemoveMediaPropertiesChanged(self.media);
        let _ = self.session.RemovePlaybackInfoChanged(self.playback);
        let _ = self.session.RemoveTimelinePropertiesChanged(self.timeline);
    }
}

/// Reads everything we use from a session. Fields that fail to read come
/// back empty / zero rather than failing the whole reading.
pub fn read(session: &Session, now_ms: i64) -> Reading {
    let props = session
        .TryGetMediaPropertiesAsync()
        .and_then(|op| op.join())
        .ok();
    let text = |field: fn(&MediaProps) -> Result<HSTRING>| {
        props
            .as_ref()
            .and_then(|p| field(p).ok())
            .map(|s| s.to_string())
            .unwrap_or_default()
    };
    let playback = session.GetPlaybackInfo().ok();
    let status = playback
        .as_ref()
        .and_then(|p| p.PlaybackStatus().ok())
        .map_or(PlayerStatus::Closed, convert_status);
    let rate = playback
        .as_ref()
        .and_then(|p| p.PlaybackRate().ok())
        .and_then(|r| r.Value().ok());
    let timeline = session.GetTimelineProperties().ok();
    let span = |field: fn(&Timeline) -> Result<TimeSpan>| {
        timeline
            .as_ref()
            .and_then(|t| field(t).ok())
            .map_or(0, timespan_to_ms)
    };
    Reading {
        title: text(MediaProps::Title),
        artist: text(MediaProps::Artist),
        album: text(MediaProps::AlbumTitle),
        status,
        rate,
        position_ms: span(Timeline::Position),
        end_ms: span(Timeline::EndTime),
        last_updated_ms: timeline
            .as_ref()
            .and_then(|t| t.LastUpdatedTime().ok())
            .and_then(datetime_to_unix_ms),
        read_at_ms: now_ms,
    }
}

fn convert_status(status: Status) -> PlayerStatus {
    match status {
        Status::Opened => PlayerStatus::Opened,
        Status::Changing => PlayerStatus::Changing,
        Status::Stopped => PlayerStatus::Stopped,
        Status::Playing => PlayerStatus::Playing,
        Status::Paused => PlayerStatus::Paused,
        _ => PlayerStatus::Closed,
    }
}
