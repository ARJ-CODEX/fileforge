//! FileForge Rust core by A.R.J.
//! Slicing-by-8 CRC-32 (IEEE 802.3), matching the JavaScript reference
//! implementation in core.js bit for bit. The JavaScript implementation
//! remains the fallback whenever this module cannot load.

const fn make_table() -> [[u32; 256]; 8] {
    let mut table = [[0u32; 256]; 8];
    let mut n = 0usize;
    while n < 256 {
        let mut c = n as u32;
        let mut k = 0;
        while k < 8 {
            c = if c & 1 != 0 { 0xEDB88320 ^ (c >> 1) } else { c >> 1 };
            k += 1;
        }
        table[0][n] = c;
        n += 1;
    }
    let mut t = 1usize;
    while t < 8 {
        let mut n = 0usize;
        while n < 256 {
            table[t][n] = table[0][(table[t - 1][n] & 0xff) as usize] ^ (table[t - 1][n] >> 8);
            n += 1;
        }
        t += 1;
    }
    table
}

static TABLE: [[u32; 256]; 8] = make_table();

/// Allocate space for `n` bytes. Returns null on failure.
#[no_mangle]
pub extern "C" fn alloc_u8(n: usize) -> *mut u8 {
    if n == 0 || n > (1usize << 31) {
        return std::ptr::null_mut();
    }
    let mut buf: Vec<u8> = Vec::with_capacity(n);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// Free a buffer created by `alloc_u8` with the same length.
#[no_mangle]
pub unsafe extern "C" fn dealloc_u8(ptr: *mut u8, n: usize) {
    if !ptr.is_null() && n > 0 {
        drop(Vec::from_raw_parts(ptr, 0, n));
    }
}

/// CRC-32 (IEEE) of the byte range, as an unsigned 32-bit value.
#[no_mangle]
pub unsafe extern "C" fn crc32(ptr: *const u8, len: usize) -> u32 {
    if ptr.is_null() || len == 0 {
        return 0;
    }
    let data = std::slice::from_raw_parts(ptr, len);
    let mut crc: u32 = 0xFFFF_FFFF;
    let mut chunks = data.chunks_exact(8);
    for chunk in &mut chunks {
        let lo = u32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]) ^ crc;
        let hi = u32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]);
        crc = TABLE[7][(lo & 0xff) as usize]
            ^ TABLE[6][((lo >> 8) & 0xff) as usize]
            ^ TABLE[5][((lo >> 16) & 0xff) as usize]
            ^ TABLE[4][(lo >> 24) as usize]
            ^ TABLE[3][(hi & 0xff) as usize]
            ^ TABLE[2][((hi >> 8) & 0xff) as usize]
            ^ TABLE[1][((hi >> 16) & 0xff) as usize]
            ^ TABLE[0][(hi >> 24) as usize];
    }
    for &b in chunks.remainder() {
        crc = TABLE[0][((crc ^ b as u32) & 0xff) as usize] ^ (crc >> 8);
    }
    crc ^ 0xFFFF_FFFF
}

#[cfg(test)]
mod tests {
    #[test]
    fn known_vector() {
        let data = b"123456789";
        let crc = unsafe { super::crc32(data.as_ptr(), data.len()) };
        assert_eq!(crc, 0xCBF43926);
    }
}
