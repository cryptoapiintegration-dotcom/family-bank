package params

import (
	"bytes"
	"encoding/hex"
	"errors"
	"strings"
	"testing"

	"github.com/cosmos/cosmos-sdk/types/bech32"
)

func TestEncodeAndDecodeEIP55_CanonicalVectors(t *testing.T) {
	// Official EIP-55 test vectors from https://eips.ethereum.org/EIPS/eip-55
	vectors := []string{
		"0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
		"0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
		"0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB",
		"0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb",
		"0x0000000000000000000000000000000000000000",
		"0xFFfFfFffFFfffFFfFFfFFFFFffFFFffffFfFFFfF",
	}

	for _, want := range vectors {
		raw, err := hex.DecodeString(want[2:])
		if err != nil {
			t.Fatalf("decode vector %s: %v", want, err)
		}
		got, err := EncodeEIP55(raw)
		if err != nil {
			t.Fatalf("EncodeEIP55(%s): %v", want, err)
		}
		if got != want {
			t.Fatalf("EncodeEIP55 mismatch:\n got:  %s\n want: %s", got, want)
		}
		decoded, err := DecodeEIP55(got)
		if err != nil {
			t.Fatalf("DecodeEIP55(%s): %v", got, err)
		}
		if !bytes.Equal(decoded, raw) {
			t.Fatalf("DecodeEIP55 payload mismatch for %s", got)
		}
		if err := ValidateEIP55(got); err != nil {
			t.Fatalf("ValidateEIP55(%s): %v", got, err)
		}
	}
}

func TestDecodeEIP55_RejectsInvalidInputs(t *testing.T) {
	valid := "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed"

	// Flip a single letter's case
	flipped := "0x5aaeb6053F3E94C9b9A09f33669435E7Ef1BeAed"
	allLower := strings.ToLower(valid)
	allUpper := "0x" + strings.ToUpper(valid[2:])
	upperPrefix := "0X" + valid[2:]

	cases := []struct {
		name    string
		input   string
		wantErr error
	}{
		{"empty", "", ErrInvalidEIP55Format},
		{"no_prefix", valid[2:], ErrInvalidEIP55Format},
		{"uppercase_0X", upperPrefix, ErrInvalidEIP55Format},
		{"too_short", valid[:41], ErrInvalidEIP55Format},
		{"too_long", valid + "0", ErrInvalidEIP55Format},
		{"non_hex", "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeZ", ErrInvalidEIP55Format},
		{"single_case_flip", flipped, ErrInvalidEIP55Checksum},
		{"all_lowercase_unchecksummed", allLower, ErrInvalidEIP55Checksum},
		{"all_uppercase_unchecksummed", allUpper, ErrInvalidEIP55Checksum},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := DecodeEIP55(tc.input)
			if err == nil {
				t.Fatalf("expected error for %q, got nil", tc.input)
			}
			if !errors.Is(err, tc.wantErr) {
				t.Fatalf("expected %v for %q, got %v", tc.wantErr, tc.input, err)
			}
		})
	}
}

func TestBech32EIP55BijectionAcrossPrefixes(t *testing.T) {
	raw, err := hex.DecodeString("5aaeb6053f3e94c9b9a09f33669435e7ef1beaed")
	if err != nil {
		t.Fatalf("hex decode: %v", err)
	}
	wantHex := "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed"

	for _, prefix := range []string{"fbank", "home", "firma", "fam2026"} {
		b32, err := EIP55ToBech32ForPrefix(wantHex, prefix)
		if err != nil {
			t.Fatalf("EIP55ToBech32ForPrefix(%s): %v", prefix, err)
		}
		if !strings.HasPrefix(b32, prefix+"1") {
			t.Fatalf("expected prefix %s1, got %s", prefix, b32)
		}
		gotHex, err := Bech32ToEIP55(b32)
		if err != nil {
			t.Fatalf("Bech32ToEIP55(%s): %v", b32, err)
		}
		if gotHex != wantHex {
			t.Fatalf("roundtrip mismatch for %s: got %s want %s", prefix, gotHex, wantHex)
		}

		// NormalizeAccountAddressForPrefix accepts both 0x and <prefix>1...
		normB32FromHex, normHexFromHex, fmtHex, err := NormalizeAccountAddressForPrefix(wantHex, prefix)
		if err != nil {
			t.Fatalf("NormalizeAccountAddressForPrefix(hex, %s): %v", prefix, err)
		}
		if normB32FromHex != b32 || normHexFromHex != wantHex || fmtHex != "hex" {
			t.Fatalf("unexpected normalize(hex): %q %q %q", normB32FromHex, normHexFromHex, fmtHex)
		}

		normB32FromB32, normHexFromB32, fmtB32, err := NormalizeAccountAddressForPrefix(b32, prefix)
		if err != nil {
			t.Fatalf("NormalizeAccountAddressForPrefix(bech32, %s): %v", prefix, err)
		}
		if normB32FromB32 != b32 || normHexFromB32 != wantHex || fmtB32 != "bech32" {
			t.Fatalf("unexpected normalize(bech32): %q %q %q", normB32FromB32, normHexFromB32, fmtB32)
		}

		// Wrong prefix must be rejected
		otherPrefix := "other"
		if prefix == "other" {
			otherPrefix = "fbank"
		}
		if _, _, _, err := NormalizeAccountAddressForPrefix(b32, otherPrefix); err == nil {
			t.Fatalf("expected prefix mismatch error for %s against %s", b32, otherPrefix)
		}
	}

	// Non-20-byte (32-byte CosmWasm contract) and pseudo-addresses must fail Bech32ToEIP55 and return "" in TryBech32ToEIP55
	contract32 := make([]byte, 32)
	copy(contract32, raw)
	contractB32, err := bech32.ConvertAndEncode("fbank", contract32)
	if err != nil {
		t.Fatalf("encode 32-byte contract: %v", err)
	}
	if _, err := Bech32ToEIP55(contractB32); err == nil {
		t.Fatalf("expected error for 32-byte contract address %s", contractB32)
	}
	if got := TryBech32ToEIP55(contractB32); got != "" {
		t.Fatalf("expected empty string for 32-byte contract, got %q", got)
	}
	for _, pseudo := range []string{"", "treasury", "external", "burned"} {
		if got := TryBech32ToEIP55(pseudo); got != "" {
			t.Fatalf("expected empty string for pseudo-address %q, got %q", pseudo, got)
		}
	}
}
