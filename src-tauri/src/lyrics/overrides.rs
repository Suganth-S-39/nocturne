//! Your own lyrics: `.lrc` files dropped onto the window are stored as
//! `%APPDATA%\Nocturne\lyrics\<lyrics key>.lrc` and win over everything else
//! (PROMPT.md §5.2). Files are read with a size limit and must be UTF-8 or
//! UTF-16 with a byte-order mark (what lyrics editors write).

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// Far more than any real lyrics file; protects against dropping a movie.
pub const MAX_FILE_BYTES: u64 = 1 << 20;

pub struct Overrides {
    dir: PathBuf,
}

impl Overrides {
    pub fn new(dir: PathBuf) -> Self {
        Overrides { dir }
    }

    pub fn path_for(&self, key: &str) -> PathBuf {
        self.dir.join(format!("{key}.lrc"))
    }

    /// The saved file for this song, if there is one.
    pub fn load(&self, key: &str) -> Option<String> {
        read_lyrics_file(&self.path_for(key)).ok()
    }

    /// Saves lyrics for a song (as UTF-8), replacing any earlier file.
    pub fn save(&self, key: &str, text: &str) -> io::Result<PathBuf> {
        fs::create_dir_all(&self.dir)?;
        let path = self.path_for(key);
        fs::write(&path, text)?;
        Ok(path)
    }
}

/// Reads a lyrics file, refusing huge files and unknown encodings.
pub fn read_lyrics_file(path: &Path) -> Result<String, String> {
    let size = fs::metadata(path).map_err(|e| e.to_string())?.len();
    if size > MAX_FILE_BYTES {
        return Err("That file is too large to be a lyrics file.".into());
    }
    decode(&fs::read(path).map_err(|e| e.to_string())?)
}

/// UTF-8 (with or without BOM) or UTF-16 LE/BE with BOM.
pub fn decode(bytes: &[u8]) -> Result<String, String> {
    let utf16 = |units: Vec<u16>| String::from_utf16(&units).map_err(|_| bad_encoding());
    if let Some(rest) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8(rest.to_vec()).map_err(|_| bad_encoding());
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        let (pairs, _) = rest.as_chunks::<2>();
        return utf16(pairs.iter().map(|&pair| u16::from_le_bytes(pair)).collect());
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        let (pairs, _) = rest.as_chunks::<2>();
        return utf16(pairs.iter().map(|&pair| u16::from_be_bytes(pair)).collect());
    }
    String::from_utf8(bytes.to_vec()).map_err(|_| bad_encoding())
}

fn bad_encoding() -> String {
    "That file isn't UTF-8 text. Save it as UTF-8 and drop it again.".into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_utf8_with_and_without_bom() {
        assert_eq!(decode("[00:01.00]हम".as_bytes()).unwrap(), "[00:01.00]हम");
        let mut with_bom = vec![0xEF, 0xBB, 0xBF];
        with_bom.extend_from_slice("x".as_bytes());
        assert_eq!(decode(&with_bom).unwrap(), "x");
    }

    #[test]
    fn decodes_utf16_with_bom() {
        let text = "[00:01.00]夜";
        let mut le = vec![0xFF, 0xFE];
        le.extend(text.encode_utf16().flat_map(u16::to_le_bytes));
        assert_eq!(decode(&le).unwrap(), text);
        let mut be = vec![0xFE, 0xFF];
        be.extend(text.encode_utf16().flat_map(u16::to_be_bytes));
        assert_eq!(decode(&be).unwrap(), text);
    }

    #[test]
    fn rejects_other_encodings() {
        // "café" in Windows-1252.
        assert!(decode(&[0x63, 0x61, 0x66, 0xE9]).is_err());
    }

    #[test]
    fn saves_and_loads_by_key() {
        let dir =
            std::env::temp_dir().join(format!("nocturne-overrides-test-{}", std::process::id()));
        let overrides = Overrides::new(dir.clone());
        assert_eq!(overrides.load("abc"), None);
        overrides.save("abc", "[00:01.00]mine").unwrap();
        assert_eq!(overrides.load("abc").as_deref(), Some("[00:01.00]mine"));
        let _ = fs::remove_dir_all(dir);
    }
}
