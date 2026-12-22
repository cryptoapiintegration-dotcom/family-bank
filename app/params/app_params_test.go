package params

import (
	"os"
	"os/exec"
	"strings"
	"testing"

	"github.com/cosmos/cosmos-sdk/crypto/keys/secp256k1"
	sdk "github.com/cosmos/cosmos-sdk/types"
)

func TestValidateAddressPrefix(t *testing.T) {
	valid := []string{
		"ab",               // min length 2
		"home",             // 4
		"fbank",            // 5 (Family Bank default)
		"firma",            // 5 (FirmaChain default)
		"family",           // 6
		"a1",               // letter + digit
		"bank2026",         // letters + digits
		"a234567890123456", // max length 16
	}
	for _, p := range valid {
		if err := ValidateAddressPrefix(p); err != nil {
			t.Errorf("ValidateAddressPrefix(%q) unexpectedly failed: %v", p, err)
		}
	}

	invalid := []string{
		"",                  // empty
		" ",                 // whitespace only
		"   ",               // multiple spaces
		"a",                 // too short (1)
		"a2345678901234567", // too long (17)
		"Home",              // uppercase
		"FBANK",             // uppercase
		"1home",             // starts with digit
		"0x",                // starts with digit
		"my-bank",           // hyphen
		"my_bank",           // underscore
		"my.bank",           // dot
		" fbank",            // leading space
		"fbank ",            // trailing space
		"fbank\n",           // newline
		"fbank!",            // special char
		"дом",               // non-ASCII
	}
	for _, p := range invalid {
		if err := ValidateAddressPrefix(p); err == nil {
			t.Errorf("ValidateAddressPrefix(%q) expected error, got nil", p)
		}
	}
}

func TestResolveAddressPrefixFromEnv(t *testing.T) {
	origVal, hadOrig := os.LookupEnv(AddressPrefixEnvVar)
	t.Cleanup(func() {
		if hadOrig {
			_ = os.Setenv(AddressPrefixEnvVar, origVal)
		} else {
			_ = os.Unsetenv(AddressPrefixEnvVar)
		}
	})

	_ = os.Unsetenv(AddressPrefixEnvVar)
	got, err := ResolveAddressPrefixFromEnv(AccountAddressPrefix)
	if err != nil || got != "firma" {
		t.Fatalf("unset with firma default: got (%q, %v), want (\"firma\", nil)", got, err)
	}
	got, err = ResolveAddressPrefixFromEnv(DefaultFamilyBankAddressPrefix)
	if err != nil || got != "fbank" {
		t.Fatalf("unset with fbank default: got (%q, %v), want (\"fbank\", nil)", got, err)
	}

	_ = os.Setenv(AddressPrefixEnvVar, "home")
	got, err = ResolveAddressPrefixFromEnv(DefaultFamilyBankAddressPrefix)
	if err != nil || got != "home" {
		t.Fatalf("set home: got (%q, %v), want (\"home\", nil)", got, err)
	}

	for _, bad := range []string{"", "   ", "HOME", "1bank", "bad-prefix", "a", "a2345678901234567"} {
		_ = os.Setenv(AddressPrefixEnvVar, bad)
		if _, err := ResolveAddressPrefixFromEnv(DefaultFamilyBankAddressPrefix); err == nil {
			t.Errorf("expected error for %s=%q without fallback, got nil", AddressPrefixEnvVar, bad)
		}
	}
}

func TestApplyAddressPrefixAllSixDerived(t *testing.T) {
	orig := Bech32Prefix
	t.Cleanup(func() { _ = ApplyAddressPrefix(orig) })

	if err := ApplyAddressPrefix("home"); err != nil {
		t.Fatalf("ApplyAddressPrefix(home): %v", err)
	}
	if Bech32PrefixAccAddr != "home" ||
		Bech32PrefixAccPub != "homepub" ||
		Bech32PrefixValAddr != "homevaloper" ||
		Bech32PrefixValPub != "homevaloperpub" ||
		Bech32PrefixConsAddr != "homevalcons" ||
		Bech32PrefixConsPub != "homevalconspub" {
		t.Fatalf("unexpected 6 prefixes: acc=%q/%q val=%q/%q cons=%q/%q",
			Bech32PrefixAccAddr, Bech32PrefixAccPub,
			Bech32PrefixValAddr, Bech32PrefixValPub,
			Bech32PrefixConsAddr, Bech32PrefixConsPub)
	}
}

func TestSetSdkConfigAndSealSubprocess(t *testing.T) {
	if prefix := os.Getenv("TEST_SEAL_SUBPROCESS_PREFIX"); prefix != "" {
		if err := SetSdkConfigAndSealForPrefix(prefix); err != nil {
			t.Fatalf("SetSdkConfigAndSealForPrefix(%q): %v", prefix, err)
		}
		cfg := sdk.GetConfig()
		if cfg.GetBech32AccountAddrPrefix() != prefix ||
			cfg.GetBech32AccountPubPrefix() != prefix+"pub" ||
			cfg.GetBech32ValidatorAddrPrefix() != prefix+"valoper" ||
			cfg.GetBech32ValidatorPubPrefix() != prefix+"valoperpub" ||
			cfg.GetBech32ConsensusAddrPrefix() != prefix+"valcons" ||
			cfg.GetBech32ConsensusPubPrefix() != prefix+"valconspub" {
			t.Fatalf("sdk config prefixes mismatch for %q", prefix)
		}
		priv := secp256k1.GenPrivKey()
		addr := sdk.AccAddress(priv.PubKey().Address()).String()
		if !strings.HasPrefix(addr, prefix+"1") || len(addr) != len(prefix)+39 {
			t.Fatalf("unexpected generated address %q for prefix %q", addr, prefix)
		}
		// Calling again with same prefix succeeds (idempotent).
		if err := SetSdkConfigAndSealForPrefix(prefix); err != nil {
			t.Fatalf("repeat SetSdkConfigAndSealForPrefix(%q): %v", prefix, err)
		}
		// Attempting to mutate sealed config with a different prefix must fail.
		other := "other"
		if prefix == "other" {
			other = "home"
		}
		if err := SetSdkConfigAndSealForPrefix(other); err == nil {
			t.Fatalf("expected error changing sealed prefix from %q to %q", prefix, other)
		}
		return
	}

	for _, prefix := range []string{"ab", "home", "fbank", "family"} {
		t.Run(prefix, func(t *testing.T) {
			cmd := exec.Command(os.Args[0], "-test.run=^TestSetSdkConfigAndSealSubprocess$")
			cmd.Env = append(os.Environ(), "TEST_SEAL_SUBPROCESS_PREFIX="+prefix)
			out, err := cmd.CombinedOutput()
			if err != nil {
				t.Fatalf("subprocess failed for prefix %q: %v\n%s", prefix, err, string(out))
			}
		})
	}
}
