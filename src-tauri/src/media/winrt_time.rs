//! Conversions between WinRT time values and milliseconds.
//!
//! WinRT `DateTime` counts 100-nanosecond ticks since 1601-01-01 00:00 UTC
//! (the Windows FILETIME epoch); `TimeSpan` is a duration in the same ticks.
//! GSMTC reports the playback position as a `TimeSpan` sampled at a
//! `DateTime` (`LastUpdatedTime`), so both must convert exactly for the
//! position interpolation to be right.

use windows::Foundation::{DateTime, TimeSpan};

/// 100-ns ticks per millisecond.
pub const TICKS_PER_MS: i64 = 10_000;

/// Ticks from 1601-01-01 to 1970-01-01 (369 years, 89 of them leap years).
pub const UNIX_EPOCH_TICKS: i64 = 116_444_736_000_000_000;

/// Milliseconds since the Unix epoch for a WinRT `DateTime` tick count.
/// Returns `None` for 0, which WinRT uses for "never set".
pub fn datetime_ticks_to_unix_ms(ticks: i64) -> Option<i64> {
    (ticks != 0).then(|| (ticks - UNIX_EPOCH_TICKS).div_euclid(TICKS_PER_MS))
}

/// Milliseconds in a WinRT `TimeSpan` tick count (rounded down).
pub fn timespan_ticks_to_ms(ticks: i64) -> i64 {
    ticks.div_euclid(TICKS_PER_MS)
}

/// [`datetime_ticks_to_unix_ms`] for a WinRT `DateTime`.
pub fn datetime_to_unix_ms(value: DateTime) -> Option<i64> {
    datetime_ticks_to_unix_ms(value.UniversalTime)
}

/// [`timespan_ticks_to_ms`] for a WinRT `TimeSpan`.
pub fn timespan_to_ms(value: TimeSpan) -> i64 {
    timespan_ticks_to_ms(value.Duration)
}

#[cfg(test)]
mod tests {
    use super::*;

    // Expected values computed independently with Python's datetime.

    #[test]
    fn unix_epoch_is_zero() {
        assert_eq!(datetime_ticks_to_unix_ms(116_444_736_000_000_000), Some(0));
    }

    #[test]
    fn known_dates_convert() {
        // 2000-01-01T00:00:00Z, a well-known FILETIME value.
        assert_eq!(
            datetime_ticks_to_unix_ms(125_911_584_000_000_000),
            Some(946_684_800_000)
        );
        // 2026-11-26T12:34:56.789Z
        assert_eq!(
            datetime_ticks_to_unix_ms(134_401_700_967_890_000),
            Some(1_795_696_496_789)
        );
    }

    #[test]
    fn sub_millisecond_ticks_round_down() {
        let base = 134_401_700_967_890_000;
        assert_eq!(
            datetime_ticks_to_unix_ms(base + 9_999),
            Some(1_795_696_496_789)
        );
        assert_eq!(
            datetime_ticks_to_unix_ms(base + 10_000),
            Some(1_795_696_496_790)
        );
    }

    #[test]
    fn zero_means_never_set() {
        assert_eq!(datetime_ticks_to_unix_ms(0), None);
        assert_eq!(datetime_to_unix_ms(DateTime { UniversalTime: 0 }), None);
    }

    #[test]
    fn timespans_convert() {
        // 3:45.500
        assert_eq!(timespan_ticks_to_ms(2_255_000_000), 225_500);
        assert_eq!(
            timespan_to_ms(TimeSpan {
                Duration: 2_255_000_000
            }),
            225_500
        );
        assert_eq!(timespan_ticks_to_ms(0), 0);
        // Rounds toward negative infinity, so -0.5 ms is -1 ms, not 0.
        assert_eq!(timespan_ticks_to_ms(-5_000), -1);
    }
}
