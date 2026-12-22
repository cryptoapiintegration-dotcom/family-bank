package params

import (
	"encoding/hex"
	"errors"
	"fmt"
	"strings"

	"github.com/cosmos/cosmos-sdk/types/bech32"
	"golang.org/x/crypto/sha3"
)

const (
	AccountAddrByteLen = 20
	EIP55AddrLen       = 42
)

var (
	ErrInvalidEIP55Format   = errors.New("invalid 0x address format")
	ErrInvalidEIP55Checksum = errors.New("invalid EIP-55 checksum")
	ErrInvalidBech32Account = errors.New("invalid 20-byte bech32 account address")
)

// EncodeEIP55 encodes a 20-byte account address payload into canonical EIP-55
// mixed-case hexadecimal format ("0x" + 40 checksummed hex chars) using legacy
// Keccak-256 (0x01 padding, not NIST SHA3-256).
func EncodeEIP55(raw []byte) (string, error) {
	if len(raw) != AccountAddrByteLen {
		return "", fmt.Errorf("%w: expected %d bytes, got %d", ErrInvalidEIP55Format, AccountAddrByteLen, len(raw))
	}
	lowerHex := hex.EncodeToString(raw)

	h := sha3.NewLegacyKeccak256()
	_, _ = h.Write([]byte(lowerHex))
	digest := h.Sum(nil)

	out := make([]byte, EIP55AddrLen)
	out[0] = '0'
	out[1] = 'x'
	for i := 0; i < len(lowerHex); i++ {
		ch := lowerHex[i]
		if ch >= 'a' && ch <= 'f' {
			nibble := digest[i/2]
			if i%2 == 0 {
				nibble >>= 4
			} else {
				nibble &= 0x0f
			}
			if nibble >= 8 {
				ch -= 'a' - 'A'
			}
		}
		out[2+i] = ch
	}
	return string(out), nil
}

// DecodeEIP55 strictly validates a 0x-prefixed EIP-55 address and returns its
// 20-byte payload. Rejects uppercase "0X", wrong length, non-hex characters,
// and any case mismatch against EncodeEIP55(bytes20).
func DecodeEIP55(addr string) ([]byte, error) {
	if len(addr) != EIP55AddrLen {
		return nil, fmt.Errorf("%w: expected %d characters, got %d", ErrInvalidEIP55Format, EIP55AddrLen, len(addr))
	}
	if addr[0] != '0' || addr[1] != 'x' {
		return nil, fmt.Errorf("%w: must start with lowercase 0x prefix", ErrInvalidEIP55Format)
	}
	hexPart := addr[2:]
	for i := 0; i < len(hexPart); i++ {
		c := hexPart[i]
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')) {
			return nil, fmt.Errorf("%w: non-hex character %q at position %d", ErrInvalidEIP55Format, c, i+2)
		}
	}
	raw, err := hex.DecodeString(hexPart)
	if err != nil || len(raw) != AccountAddrByteLen {
		return nil, fmt.Errorf("%w: failed to decode 20-byte hex payload", ErrInvalidEIP55Format)
	}
	expected, err := EncodeEIP55(raw)
	if err != nil {
		return nil, err
	}
	if addr != expected {
		return nil, fmt.Errorf("%w: address does not match canonical EIP-55 case", ErrInvalidEIP55Checksum)
	}
	return raw, nil
}

// ValidateEIP55 strictly validates a 0x-prefixed EIP-55 address.
func ValidateEIP55(addr string) error {
	_, err := DecodeEIP55(addr)
	return err
}

// Bech32ToEIP55 converts any valid 20-byte Bech32 account address (regardless
// of HRP) into its canonical EIP-55 0x... representation.
// Returns an error for non-Bech32 strings, pseudo-addresses ("treasury", etc.),
// or 32-byte CosmWasm contract addresses.
func Bech32ToEIP55(bech32Addr string) (string, error) {
	trimmed := strings.TrimSpace(bech32Addr)
	if trimmed == "" {
		return "", fmt.Errorf("%w: empty address", ErrInvalidBech32Account)
	}
	hrp, bz, err := bech32.DecodeAndConvert(trimmed)
	if err != nil || hrp == "" {
		return "", fmt.Errorf("%w: %v", ErrInvalidBech32Account, err)
	}
	if len(bz) != AccountAddrByteLen {
		return "", fmt.Errorf("%w: expected %d-byte payload, got %d bytes", ErrInvalidBech32Account, AccountAddrByteLen, len(bz))
	}
	return EncodeEIP55(bz)
}

// TryBech32ToEIP55 converts a 20-byte Bech32 account address to EIP-55 0x... or
// returns "" for non-20-byte addresses (such as pseudo-addresses or 32-byte contracts).
func TryBech32ToEIP55(bech32Addr string) string {
	hexAddr, err := Bech32ToEIP55(bech32Addr)
	if err != nil {
		return ""
	}
	return hexAddr
}

// EIP55ToBech32ForPrefix strictly validates an EIP-55 0x... address and encodes
// its 20-byte payload as a Bech32 address with the given validated prefix.
func EIP55ToBech32ForPrefix(eip55Addr, prefix string) (string, error) {
	if err := ValidateAddressPrefix(prefix); err != nil {
		return "", err
	}
	raw, err := DecodeEIP55(eip55Addr)
	if err != nil {
		return "", err
	}
	return bech32.ConvertAndEncode(prefix, raw)
}

// NormalizeAccountAddressForPrefix accepts either a strict EIP-55 0x... address
// or a 20-byte Bech32 address matching prefix, returning:
//   - bech32Addr: canonical lowercase <prefix>1... address
//   - eip55Addr: canonical EIP-55 0x... address
//   - inputFormat: "hex" or "bech32"
func NormalizeAccountAddressForPrefix(input, prefix string) (bech32Addr, eip55Addr, inputFormat string, err error) {
	if err := ValidateAddressPrefix(prefix); err != nil {
		return "", "", "", err
	}
	trimmed := strings.TrimSpace(input)
	if trimmed == "" {
		return "", "", "", fmt.Errorf("%w: empty address", ErrInvalidBech32Account)
	}
	if strings.HasPrefix(trimmed, "0x") || strings.HasPrefix(trimmed, "0X") {
		raw, err := DecodeEIP55(trimmed)
		if err != nil {
			return "", "", "", err
		}
		b32, err := bech32.ConvertAndEncode(prefix, raw)
		if err != nil {
			return "", "", "", err
		}
		return b32, trimmed, "hex", nil
	}
	hrp, bz, err := bech32.DecodeAndConvert(trimmed)
	if err != nil {
		return "", "", "", fmt.Errorf("%w: %v", ErrInvalidBech32Account, err)
	}
	if hrp != prefix {
		return "", "", "", fmt.Errorf("%w: prefix mismatch (got %q, want %q)", ErrInvalidBech32Account, hrp, prefix)
	}
	if len(bz) != AccountAddrByteLen {
		return "", "", "", fmt.Errorf("%w: expected %d-byte payload, got %d bytes", ErrInvalidBech32Account, AccountAddrByteLen, len(bz))
	}
	canonicalB32, err := bech32.ConvertAndEncode(prefix, bz)
	if err != nil {
		return "", "", "", err
	}
	hexAddr, err := EncodeEIP55(bz)
	if err != nil {
		return "", "", "", err
	}
	return canonicalB32, hexAddr, "bech32", nil
}
