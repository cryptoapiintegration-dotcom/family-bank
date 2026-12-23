//! Autonomous Keccak-256 (EIP-55) and BIP-173 Bech32 codec for 20-byte Cosmos account addresses.
//! Zero external crates; works identically in wasm32-unknown-unknown and unit tests without
//! depending on MockApi::addr_canonicalize (which uses 32-byte canonical addresses).

const KECCAK_RC: [u64; 24] = [
    0x0000_0000_0000_0001,
    0x0000_0000_0000_8082,
    0x8000_0000_0000_808a,
    0x8000_0000_8000_8000,
    0x0000_0000_0000_808b,
    0x0000_0000_8000_0001,
    0x8000_0000_8000_8081,
    0x8000_0000_0000_8009,
    0x0000_0000_0000_008a,
    0x0000_0000_0000_0088,
    0x0000_0000_8000_8009,
    0x0000_0000_8000_000a,
    0x0000_0000_8000_808b,
    0x8000_0000_0000_008b,
    0x8000_0000_0000_8089,
    0x8000_0000_0000_8003,
    0x8000_0000_0000_8002,
    0x8000_0000_0000_0080,
    0x0000_0000_0000_800a,
    0x8000_0000_8000_000a,
    0x8000_0000_8000_8081,
    0x8000_0000_0000_8080,
    0x0000_0000_8000_0001,
    0x8000_0000_8000_8008,
];

const KECCAK_RHO: [u32; 24] = [
    1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14, 27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44,
];

const KECCAK_PILN: [usize; 24] = [
    10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4, 15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1,
];

fn keccak_f1600(st: &mut [u64; 25]) {
    let mut bc = [0u64; 5];
    for &rc in &KECCAK_RC {
        // Theta
        for i in 0..5 {
            bc[i] = st[i] ^ st[i + 5] ^ st[i + 10] ^ st[i + 15] ^ st[i + 20];
        }
        for i in 0..5 {
            let t = bc[(i + 4) % 5] ^ bc[(i + 1) % 5].rotate_left(1);
            for j in (0..25).step_by(5) {
                st[j + i] ^= t;
            }
        }

        // Rho and Pi
        let mut t = st[1];
        for i in 0..24 {
            let j = KECCAK_PILN[i];
            bc[0] = st[j];
            st[j] = t.rotate_left(KECCAK_RHO[i]);
            t = bc[0];
        }

        // Chi
        for j in (0..25).step_by(5) {
            for i in 0..5 {
                bc[i] = st[j + i];
            }
            for i in 0..5 {
                st[j + i] ^= (!bc[(i + 1) % 5]) & bc[(i + 2) % 5];
            }
        }

        // Iota
        st[0] ^= rc;
    }
}

/// Legacy Keccak-256 (0x01 domain separator, as required by Ethereum / EIP-55).
pub fn keccak256(input: &[u8]) -> [u8; 32] {
    const RATE: usize = 136; // 1088 bits
    let mut st = [0u64; 25];
    let mut block = [0u8; RATE];

    let mut offset = 0;
    while input.len() - offset >= RATE {
        for i in 0..(RATE / 8) {
            let mut lane = [0u8; 8];
            lane.copy_from_slice(&input[offset + i * 8..offset + (i + 1) * 8]);
            st[i] ^= u64::from_le_bytes(lane);
        }
        keccak_f1600(&mut st);
        offset += RATE;
    }

    let rem = input.len() - offset;
    block[..rem].copy_from_slice(&input[offset..]);
    block[rem] = 0x01;
    block[RATE - 1] |= 0x80;

    for i in 0..(RATE / 8) {
        let mut lane = [0u8; 8];
        lane.copy_from_slice(&block[i * 8..(i + 1) * 8]);
        st[i] ^= u64::from_le_bytes(lane);
    }
    keccak_f1600(&mut st);

    let mut out = [0u8; 32];
    for i in 0..4 {
        out[i * 8..(i + 1) * 8].copy_from_slice(&st[i].to_le_bytes());
    }
    out
}

const HEX_LOWER: &[u8; 16] = b"0123456789abcdef";

pub fn encode_eip55(raw: &[u8]) -> Result<String, String> {
    if raw.len() != 20 {
        return Err(format!("expected 20-byte address, got {} bytes", raw.len()));
    }
    let mut lower = [0u8; 40];
    for (i, &b) in raw.iter().enumerate() {
        lower[i * 2] = HEX_LOWER[(b >> 4) as usize];
        lower[i * 2 + 1] = HEX_LOWER[(b & 0x0f) as usize];
    }
    let digest = keccak256(&lower);
    let mut out = String::with_capacity(42);
    out.push_str("0x");
    for (i, &ch) in lower.iter().enumerate() {
        let mut c = ch;
        if (b'a'..=b'f').contains(&c) {
            let nibble = if i % 2 == 0 {
                digest[i / 2] >> 4
            } else {
                digest[i / 2] & 0x0f
            };
            if nibble >= 8 {
                c = c - b'a' + b'A';
            }
        }
        out.push(c as char);
    }
    Ok(out)
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

pub fn decode_eip55(addr: &str) -> Result<[u8; 20], String> {
    let bytes = addr.as_bytes();
    if bytes.len() != 42 {
        return Err(format!("expected 42 characters, got {}", bytes.len()));
    }
    if bytes[0] != b'0' || bytes[1] != b'x' {
        return Err("must start with lowercase 0x prefix".to_string());
    }
    let mut raw = [0u8; 20];
    for i in 0..20 {
        let hi = hex_val(bytes[2 + i * 2])
            .ok_or_else(|| format!("non-hex character at position {}", 2 + i * 2))?;
        let lo = hex_val(bytes[2 + i * 2 + 1])
            .ok_or_else(|| format!("non-hex character at position {}", 2 + i * 2 + 1))?;
        raw[i] = (hi << 4) | lo;
    }
    let expected = encode_eip55(&raw)?;
    if addr != expected {
        return Err("invalid EIP-55 checksum".to_string());
    }
    Ok(raw)
}

const BECH32_CHARSET: &[u8; 32] = b"qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const BECH32_GEN: [u32; 5] = [0x3b6a_57b2, 0x2650_8e6d, 0x1ea1_19fa, 0x3d42_33dd, 0x2a14_62b3];

fn bech32_polymod(values: &[u8]) -> u32 {
    let mut chk: u32 = 1;
    for &v in values {
        let top = chk >> 25;
        chk = ((chk & 0x01ff_ffff) << 5) ^ (v as u32);
        for (i, &g) in BECH32_GEN.iter().enumerate() {
            if ((top >> i) & 1) != 0 {
                chk ^= g;
            }
        }
    }
    chk
}

fn bech32_hrp_expand(hrp: &str) -> Vec<u8> {
    let bytes = hrp.as_bytes();
    let mut ret = Vec::with_capacity(bytes.len() * 2 + 1);
    for &b in bytes {
        ret.push(b >> 5);
    }
    ret.push(0);
    for &b in bytes {
        ret.push(b & 31);
    }
    ret
}

fn bech32_verify_checksum(hrp: &str, data: &[u8]) -> bool {
    let mut vals = bech32_hrp_expand(hrp);
    vals.extend_from_slice(data);
    bech32_polymod(&vals) == 1
}

fn bech32_create_checksum(hrp: &str, data: &[u8]) -> [u8; 6] {
    let mut vals = bech32_hrp_expand(hrp);
    vals.extend_from_slice(data);
    vals.extend_from_slice(&[0u8; 6]);
    let polymod = bech32_polymod(&vals) ^ 1;
    let mut out = [0u8; 6];
    for i in 0..6 {
        out[i] = ((polymod >> (5 * (5 - i))) & 31) as u8;
    }
    out
}

fn convert_bits(data: &[u8], from_bits: u32, to_bits: u32, pad: bool) -> Result<Vec<u8>, String> {
    let mut acc: u32 = 0;
    let mut bits: u32 = 0;
    let maxv: u32 = (1 << to_bits) - 1;
    let mut ret = Vec::new();
    for &value in data {
        let v = value as u32;
        if (v >> from_bits) != 0 {
            return Err("invalid bit group".to_string());
        }
        acc = (acc << from_bits) | v;
        bits += from_bits;
        while bits >= to_bits {
            bits -= to_bits;
            ret.push(((acc >> bits) & maxv) as u8);
        }
    }
    if pad {
        if bits > 0 {
            ret.push(((acc << (to_bits - bits)) & maxv) as u8);
        }
    } else if bits >= from_bits || ((acc << (to_bits - bits)) & maxv) != 0 {
        return Err("invalid padding in bech32 data".to_string());
    }
    Ok(ret)
}

pub fn bech32_decode(input: &str) -> Result<(String, Vec<u8>), String> {
    if input.len() < 8 || input.len() > 90 {
        return Err("invalid bech32 length".to_string());
    }
    let mut has_lower = false;
    let mut has_upper = false;
    for b in input.bytes() {
        if !(33..=126).contains(&b) {
            return Err("invalid bech32 character range".to_string());
        }
        if b.is_ascii_lowercase() {
            has_lower = true;
        } else if b.is_ascii_uppercase() {
            has_upper = true;
        }
    }
    if has_lower && has_upper {
        return Err("mixed case in bech32 string".to_string());
    }
    let lower = input.to_ascii_lowercase();
    let pos = lower
        .rfind('1')
        .ok_or_else(|| "missing bech32 separator".to_string())?;
    if pos == 0 || pos + 7 > lower.len() {
        return Err("invalid bech32 separator position".to_string());
    }
    let hrp = &lower[..pos];
    let data_part = &lower[pos + 1..];
    let mut data5 = Vec::with_capacity(data_part.len());
    for b in data_part.bytes() {
        let idx = BECH32_CHARSET
            .iter()
            .position(|&c| c == b)
            .ok_or_else(|| "invalid bech32 data character".to_string())?;
        data5.push(idx as u8);
    }
    if !bech32_verify_checksum(hrp, &data5) {
        return Err("invalid bech32 checksum".to_string());
    }
    let payload5 = &data5[..data5.len() - 6];
    let bytes = convert_bits(payload5, 5, 8, false)?;
    Ok((hrp.to_string(), bytes))
}

pub fn bech32_encode(hrp: &str, payload: &[u8]) -> Result<String, String> {
    if hrp.is_empty() || hrp.len() > 83 {
        return Err("invalid bech32 hrp".to_string());
    }
    let hrp_lower = hrp.to_ascii_lowercase();
    let data5 = convert_bits(payload, 8, 5, true)?;
    let checksum = bech32_create_checksum(&hrp_lower, &data5);
    let mut out = String::with_capacity(hrp_lower.len() + 1 + data5.len() + 6);
    out.push_str(&hrp_lower);
    out.push('1');
    for &d in data5.iter().chain(checksum.iter()) {
        out.push(BECH32_CHARSET[d as usize] as char);
    }
    Ok(out)
}

pub fn bech32_hrp(bech32_addr: &str) -> Option<String> {
    bech32_decode(bech32_addr.trim()).ok().map(|(hrp, _)| hrp)
}

/// Converts a 20-byte BIP-173 Bech32 account address to canonical EIP-55 0x... format.
/// Returns None for 32-byte contract/MockApi addresses or non-Bech32 strings.
pub fn bech32_to_eip55(bech32_addr: &str) -> Option<String> {
    let (_hrp, payload) = bech32_decode(bech32_addr.trim()).ok()?;
    if payload.len() != 20 {
        return None;
    }
    encode_eip55(&payload).ok()
}

/// Converts a strict EIP-55 0x... address to a 20-byte Bech32 address with the given HRP.
pub fn eip55_to_bech32(eip55_addr: &str, hrp: &str) -> Result<String, String> {
    let raw = decode_eip55(eip55_addr)?;
    bech32_encode(hrp, &raw)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eip55_official_vectors() {
        let vectors = [
            "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
            "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
            "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB",
            "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb",
            "0x0000000000000000000000000000000000000000",
            "0xFFfFfFffFFfffFFfFFfFFFFFffFFFffffFfFFFfF",
        ];
        for v in vectors {
            let raw = decode_eip55(v).expect("valid eip55 vector");
            let re = encode_eip55(&raw).expect("re-encode eip55");
            assert_eq!(re, v);
        }
    }

    #[test]
    fn eip55_rejects_bad_checksum_and_format() {
        let valid = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
        assert!(decode_eip55("0x5aaeb6053F3E94C9b9A09f33669435E7Ef1BeAed").is_err());
        assert!(decode_eip55(&valid.to_ascii_lowercase()).is_err());
        assert!(decode_eip55(&format!("0X{}", &valid[2..])).is_err());
        assert!(decode_eip55(&valid[..41]).is_err());
        assert!(decode_eip55("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeZ").is_err());
    }

    #[test]
    fn bech32_eip55_bijection_across_prefixes() {
        let eip55 = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
        for hrp in ["fbank", "home", "firma"] {
            let b32 = eip55_to_bech32(eip55, hrp).expect("encode bech32");
            assert!(b32.starts_with(&format!("{hrp}1")));
            let back = bech32_to_eip55(&b32).expect("decode back to eip55");
            assert_eq!(back, eip55);
            assert_eq!(bech32_hrp(&b32).as_deref(), Some(hrp));
        }
        // 32-byte contract address returns None
        let contract32 = bech32_encode("fbank", &[7u8; 32]).unwrap();
        assert_eq!(bech32_to_eip55(&contract32), None);
    }
}
