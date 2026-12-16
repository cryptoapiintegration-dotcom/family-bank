package types

import (
	"regexp"
	"strings"

	errorsmod "cosmossdk.io/errors"
	sdk "github.com/cosmos/cosmos-sdk/types"
	sdkerrors "github.com/cosmos/cosmos-sdk/types/errors"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
)

const (
	MinSymbolLength = 3
	MaxSymbolLength = 20
	MaxNameLength   = 40
	MaxDecimal      = 36

	// UfctTokenID is the native coin, it cannot be created as a token.
	UfctTokenID = "ufct"
)

var tokenIDRegexp = regexp.MustCompile("^[a-zA-Z0-9_-]*$")

// TokenIDFromSymbol derives the bank denom of a token from its symbol.
// ex) GAMETOKEN -> ugametoken
func TokenIDFromSymbol(symbol string) string {
	return "u" + strings.ToLower(symbol)
}

// NewDenomMetadata builds the bank metadata of a token.
// With decimal == 0 the display unit would be a duplicate of the base unit,
// so only the base unit is defined and it is also the display unit.
func NewDenomMetadata(tokenID, name, symbol, tokenURI string, decimal uint64) banktypes.Metadata {
	units := []*banktypes.DenomUnit{{Denom: tokenID, Exponent: 0}}
	display := tokenID

	if decimal > 0 {
		display = strings.ToLower(symbol)
		units = append(units, &banktypes.DenomUnit{Denom: display, Exponent: uint32(decimal)})
	}

	return banktypes.Metadata{
		Description: name,
		DenomUnits:  units,
		Base:        tokenID,
		Display:     display,
		Name:        name,
		Symbol:      symbol,
		URI:         tokenURI,
	}
}

// ValidateTokenParams is the single stateless validation of the immutable
// token parameters. It is used by MsgCreateToken.ValidateBasic, by the keeper
// and by the genesis validation.
func ValidateTokenParams(tokenID, symbol, name string, decimal uint64) error {
	if len(symbol) < MinSymbolLength {
		return errorsmod.Wrap(sdkerrors.ErrInvalidRequest, "input Symbol name length cannot be less than 3.")
	}

	if len(symbol) > MaxSymbolLength {
		return errorsmod.Wrap(sdkerrors.ErrInvalidRequest, "input Symbol name lengh cannot exceed 20.")
	}

	// the display unit is lower(symbol), it must be a valid denom (starts with a
	// letter) regardless of decimal, so the rule is the same for every token
	if err := sdk.ValidateDenom(strings.ToLower(symbol)); err != nil {
		return errorsmod.Wrapf(sdkerrors.ErrInvalidRequest, "invalid symbol %q: lowercase symbol must start with a letter and contain only letters, numbers, '_' or '-' (%s).", symbol, err)
	}

	if len(name) == 0 {
		return errorsmod.Wrap(sdkerrors.ErrInvalidRequest, "input Token name cannot be empty.")
	}

	if len(name) > MaxNameLength {
		return errorsmod.Wrap(sdkerrors.ErrInvalidRequest, "input Token name lengh cannot exceed 40.")
	}

	if decimal > MaxDecimal {
		return errorsmod.Wrapf(sdkerrors.ErrInvalidRequest, "decimal cannot exceed %d.", MaxDecimal)
	}

	if tokenID == UfctTokenID {
		return errorsmod.Wrap(sdkerrors.ErrInvalidRequest, "ufct is not supported.")
	}

	if !tokenIDRegexp.MatchString(tokenID) {
		return errorsmod.Wrap(sdkerrors.ErrInvalidRequest, "only alphabet, underscore, numbers are allowed for tokenID.")
	}

	if err := sdk.ValidateDenom(tokenID); err != nil {
		return errorsmod.Wrapf(sdkerrors.ErrInvalidRequest, "invalid tokenID: %s", err)
	}

	if err := NewDenomMetadata(tokenID, name, symbol, "", decimal).Validate(); err != nil {
		return errorsmod.Wrapf(sdkerrors.ErrInvalidRequest, "invalid denom metadata: %s", err)
	}

	return nil
}
