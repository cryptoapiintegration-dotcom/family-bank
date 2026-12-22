package params

import (
	"fmt"
	"os"
	"regexp"

	"cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
)

const (
	HumanCoinUnit     = "fct"
	BaseCoinUnit      = "ufct"
	HumanCoinExponent = 18

	DefaultBondDenom = BaseCoinUnit
)

func init() {
	// Keeper.PowerReduction reads this SDK global. Setting it while this shared
	// params package initializes keeps cmd, app, and tests on the same scale.
	sdk.DefaultPowerReduction = math.NewInt(1_000_000_000_000_000_000)
}

const (
	AccountAddressPrefix           = "firma"
	DefaultFamilyBankAddressPrefix = "fbank"
	AddressPrefixEnvVar            = "ADDRESS_PREFIX"
	Name                           = "firmachain"
	NodeDir                        = ".firmachain"
)

var addressPrefixRegexp = regexp.MustCompile(`^[a-z][a-z0-9]{1,15}$`)

var (
// If EnabledSpecificProposals is "", and this is "true", then enable all x/wasm proposals.
// If EnabledSpecificProposals is "", and this is not "true", then disable all x/wasm proposals.
// ProposalsEnabled = "true"
// If set to non-empty string it must be comma-separated list of values that are all a subset
// of "EnableAllProposals" (takes precedence over ProposalsEnabled)
// https://github.com/CosmWasm/wasmd/blob/02a54d33ff2c064f3539ae12d75d027d9c665f05/x/wasm/internal/types/proposal.go#L28-L34
// EnableSpecificProposals = ""
)

// These constants are derived from the above variables.
// These are the ones we will want to use in the code, based on
// any overrides above
var (
	Bech32Prefix = AccountAddressPrefix

	// Bech32PrefixAccAddr defines the Bech32 prefix of an account's address
	Bech32PrefixAccAddr = Bech32Prefix
	// Bech32PrefixAccPub defines the Bech32 prefix of an account's public key
	Bech32PrefixAccPub = Bech32Prefix + sdk.PrefixPublic
	// Bech32PrefixValAddr defines the Bech32 prefix of a validator's operator address
	Bech32PrefixValAddr = Bech32Prefix + sdk.PrefixValidator + sdk.PrefixOperator
	// Bech32PrefixValPub defines the Bech32 prefix of a validator's operator public key
	Bech32PrefixValPub = Bech32Prefix + sdk.PrefixValidator + sdk.PrefixOperator + sdk.PrefixPublic
	// Bech32PrefixConsAddr defines the Bech32 prefix of a consensus node address
	Bech32PrefixConsAddr = Bech32Prefix + sdk.PrefixValidator + sdk.PrefixConsensus
	// Bech32PrefixConsPub defines the Bech32 prefix of a consensus node public key
	Bech32PrefixConsPub = Bech32Prefix + sdk.PrefixValidator + sdk.PrefixConsensus + sdk.PrefixPublic
)

// ValidateAddressPrefix strictly validates a Bech32 HRP address prefix.
// Allowed format: ^[a-z][a-z0-9]{1,15}$ (2..16 lowercase ASCII letters/digits starting with a letter).
func ValidateAddressPrefix(prefix string) error {
	if !addressPrefixRegexp.MatchString(prefix) {
		return fmt.Errorf(
			"invalid %s %q: must match ^[a-z][a-z0-9]{1,15}$ (2..16 lowercase Latin letters or digits, starting with a letter)",
			AddressPrefixEnvVar,
			prefix,
		)
	}
	return nil
}

// ResolveAddressPrefixFromEnv reads ADDRESS_PREFIX from the environment.
// If unset, defaultPrefix is used (after validation). If set (even empty or whitespace),
// it must strictly pass ValidateAddressPrefix without fallback.
func ResolveAddressPrefixFromEnv(defaultPrefix string) (string, error) {
	if raw, ok := os.LookupEnv(AddressPrefixEnvVar); ok {
		if err := ValidateAddressPrefix(raw); err != nil {
			return "", err
		}
		return raw, nil
	}
	if defaultPrefix == "" {
		defaultPrefix = AccountAddressPrefix
	}
	if err := ValidateAddressPrefix(defaultPrefix); err != nil {
		return "", err
	}
	return defaultPrefix, nil
}

// ApplyAddressPrefix validates prefix and updates all 6 package Bech32 prefix variables.
func ApplyAddressPrefix(prefix string) error {
	if err := ValidateAddressPrefix(prefix); err != nil {
		return err
	}
	Bech32Prefix = prefix
	Bech32PrefixAccAddr = prefix
	Bech32PrefixAccPub = prefix + sdk.PrefixPublic
	Bech32PrefixValAddr = prefix + sdk.PrefixValidator + sdk.PrefixOperator
	Bech32PrefixValPub = prefix + sdk.PrefixValidator + sdk.PrefixOperator + sdk.PrefixPublic
	Bech32PrefixConsAddr = prefix + sdk.PrefixValidator + sdk.PrefixConsensus
	Bech32PrefixConsPub = prefix + sdk.PrefixValidator + sdk.PrefixConsensus + sdk.PrefixPublic
	return nil
}

// SetSdkConfigAndSealForPrefix validates prefix, sets all 6 Bech32 prefixes on sdk.GetConfig()
// and seals the global Cosmos SDK configuration.
func SetSdkConfigAndSealForPrefix(prefix string) (err error) {
	if err := ApplyAddressPrefix(prefix); err != nil {
		return err
	}
	cfg := sdk.GetConfig()
	if cfg.GetBech32AccountAddrPrefix() == Bech32PrefixAccAddr &&
		cfg.GetBech32AccountPubPrefix() == Bech32PrefixAccPub &&
		cfg.GetBech32ValidatorAddrPrefix() == Bech32PrefixValAddr &&
		cfg.GetBech32ValidatorPubPrefix() == Bech32PrefixValPub &&
		cfg.GetBech32ConsensusAddrPrefix() == Bech32PrefixConsAddr &&
		cfg.GetBech32ConsensusPubPrefix() == Bech32PrefixConsPub {
		cfg.Seal()
		return nil
	}
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("cannot change Bech32 prefix to %q: sdk config is already sealed with %q (%v)",
				prefix, cfg.GetBech32AccountAddrPrefix(), r)
		}
	}()
	cfg.SetBech32PrefixForAccount(Bech32PrefixAccAddr, Bech32PrefixAccPub)
	cfg.SetBech32PrefixForValidator(Bech32PrefixValAddr, Bech32PrefixValPub)
	cfg.SetBech32PrefixForConsensusNode(Bech32PrefixConsAddr, Bech32PrefixConsPub)
	cfg.Seal()
	return nil
}

// SetSdkConfigAndSealFromEnv resolves ADDRESS_PREFIX (falling back to defaultPrefix only when unset),
// sets all 6 Bech32 prefixes and seals sdk.GetConfig().
func SetSdkConfigAndSealFromEnv(defaultPrefix string) (string, error) {
	prefix, err := ResolveAddressPrefixFromEnv(defaultPrefix)
	if err != nil {
		return "", err
	}
	if err := SetSdkConfigAndSealForPrefix(prefix); err != nil {
		return "", err
	}
	return prefix, nil
}

func SetSdkConfigAndSeal() {
	if _, err := SetSdkConfigAndSealFromEnv(AccountAddressPrefix); err != nil {
		panic(err)
	}
}
