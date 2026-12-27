//! Sistemin güvenli rastgele sayıları.

#[cfg(unix)]
pub fn fill(bytes: &mut [u8]) -> std::io::Result<()> {
    use std::io::Read;
    std::fs::File::open("/dev/urandom")?.read_exact(bytes)
}

#[cfg(windows)]
pub fn fill(bytes: &mut [u8]) -> std::io::Result<()> {
    use windows::Win32::Security::Cryptography::{
        BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG,
    };
    // SAFETY: tampon çağrı boyunca yaşar, boyu kendisiyle birlikte gider.
    unsafe { BCryptGenRandom(None, bytes, BCRYPT_USE_SYSTEM_PREFERRED_RNG) }
        .ok()
        .map_err(|error| std::io::Error::other(error.to_string()))
}

#[cfg(test)]
mod tests {
    #[test]
    fn fills_differently_each_time() {
        let (mut one, mut two) = ([0_u8; 32], [0_u8; 32]);
        super::fill(&mut one).unwrap();
        super::fill(&mut two).unwrap();
        assert!(one != two && one != [0; 32]);
    }
}
