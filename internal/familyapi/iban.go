package familyapi

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"math/big"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode"

	appparams "github.com/firmachain/firmachain/app/params"
)

const (
	IBANCountryCode = "FB"
	IBANBankCode    = "FMBK"
	IBANLength      = 24
	ibanHashPrefix  = "family-bank-iban-v1:"
)

var (
	ErrIBANFormat   = errors.New("неверный формат IBAN")
	ErrIBANChecksum = errors.New("неверная контрольная сумма IBAN")

	ibanStructRegexp = regexp.MustCompile(`^FB[0-9]{2}FMBK[A-Z][A-Z0-9]{3}[0-9]{12}$`)
	ibanAccountMod   = big.NewInt(1_000_000_000_000)
)

// ResolvedIBAN describes a family bank account resolved from a validated IBAN.
type ResolvedIBAN struct {
	IBAN          string `json:"iban"`
	IBANFormatted string `json:"iban_formatted"`
	UserID        string `json:"user_id"`
	DisplayName   string `json:"display_name"`
	Role          string `json:"role"`
	WalletAddr    string `json:"wallet_addr"`
	WalletAddrHex string `json:"wallet_addr_hex"`
	Denom         string `json:"denom"`
	CurrencyTag   string `json:"currency_tag"`
}

// CurrencyTagFromDenom derives a deterministic 4-character currency tag ([A-Z][A-Z0-9]{3})
// from a Cosmos bank denom (e.g. urub -> RUB0, uusd -> USD0, ueur -> EUR0, ubonus -> BONU).
func CurrencyTagFromDenom(denom string) string {
	d := strings.ToLower(strings.TrimSpace(denom))
	var sym string
	if strings.HasPrefix(d, "u") && len(d) >= 4 {
		sym = strings.ToUpper(d[1:])
	} else {
		sym = strings.ToUpper(d)
	}
	var b strings.Builder
	b.Grow(len(sym))
	for i := 0; i < len(sym); i++ {
		ch := sym[i]
		if (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') {
			b.WriteByte(ch)
		}
	}
	cleaned := b.String()
	if cleaned == "" {
		return "ACC0"
	}
	if cleaned[0] >= '0' && cleaned[0] <= '9' {
		cleaned = "C" + cleaned
	}
	if len(cleaned) > 4 {
		return cleaned[:4]
	}
	for len(cleaned) < 4 {
		cleaned += "0"
	}
	return cleaned
}

// NormalizeIBAN removes all whitespace and hyphens and converts to uppercase.
func NormalizeIBAN(raw string) string {
	var b strings.Builder
	b.Grow(len(raw))
	for _, r := range raw {
		if unicode.IsSpace(r) || r == '-' {
			continue
		}
		b.WriteRune(unicode.ToUpper(r))
	}
	return b.String()
}

// FormatIBAN formats a normalized IBAN into space-separated groups of 4 characters.
func FormatIBAN(iban string) string {
	norm := NormalizeIBAN(iban)
	if norm == "" {
		return ""
	}
	var parts []string
	for i := 0; i < len(norm); i += 4 {
		end := i + 4
		if end > len(norm) {
			end = len(norm)
		}
		parts = append(parts, norm[i:end])
	}
	return strings.Join(parts, " ")
}

// ibanMod97 computes ISO 7064 MOD 97-10 remainder using streaming integer arithmetic.
func ibanMod97(s string) (int, error) {
	rem := 0
	for i := 0; i < len(s); i++ {
		ch := s[i]
		switch {
		case ch >= '0' && ch <= '9':
			rem = (rem*10 + int(ch-'0')) % 97
		case ch >= 'A' && ch <= 'Z':
			val := int(ch-'A') + 10
			rem = (rem*100 + val) % 97
		default:
			return 0, fmt.Errorf("%w: недопустимый символ %q", ErrIBANFormat, ch)
		}
	}
	return rem, nil
}

// DeriveIBAN deterministically computes the 24-char electronic Family Bank IBAN
// (ISO 13616-1 / ISO 7064 MOD 97-10) for a (walletAddr, denom) pair using the active AddressPrefix.
func DeriveIBAN(walletAddr, denom string) (string, error) {
	return DeriveIBANForPrefix(walletAddr, denom, ActiveAddressPrefix())
}

// DeriveIBANForPrefix deterministically computes the 24-char electronic Family Bank IBAN
// for a (walletAddr, denom) pair validated against the given Bech32 address prefix.
func DeriveIBANForPrefix(walletAddr, denom, prefix string) (string, error) {
	normAddr := strings.ToLower(strings.TrimSpace(walletAddr))
	if normAddr == "" {
		return "", errors.New("wallet address is required")
	}
	if !ValidateBech32AddressForPrefix(normAddr, prefix) {
		return "", fmt.Errorf("invalid bech32 wallet address %q for prefix %q", walletAddr, prefix)
	}
	normDenom := strings.ToLower(strings.TrimSpace(denom))
	if normDenom == "" {
		return "", errors.New("denom is required")
	}

	digest := sha256.Sum256([]byte(ibanHashPrefix + normAddr + ":" + normDenom))
	accNum := new(big.Int).SetBytes(digest[:16])
	accNum.Mod(accNum, ibanAccountMod)
	accDigits := fmt.Sprintf("%012d", accNum.Uint64())

	cc := CurrencyTagFromDenom(normDenom)
	bban := IBANBankCode + cc + accDigits
	rem, err := ibanMod97(bban + IBANCountryCode + "00")
	if err != nil {
		return "", err
	}
	checkDigits := 98 - rem
	return fmt.Sprintf("%s%02d%s", IBANCountryCode, checkDigits, bban), nil
}

// ValidateIBAN normalizes and strictly validates a Family Bank IBAN structure and ISO 13616 mod-97 checksum.
func ValidateIBAN(raw string) (string, error) {
	norm := NormalizeIBAN(raw)
	if len(norm) != IBANLength {
		return "", fmt.Errorf("%w: длина IBAN должна быть 24 символа (получено %d)", ErrIBANFormat, len(norm))
	}
	if !ibanStructRegexp.MatchString(norm) {
		return "", fmt.Errorf("%w: ожидается структура FBkk FMBK CCCC DDDD DDDD DDDD", ErrIBANFormat)
	}
	kk, err := strconv.Atoi(norm[2:4])
	if err != nil || kk < 2 || kk > 98 {
		return "", fmt.Errorf("%w: контрольные цифры IBAN должны быть в диапазоне 02..98", ErrIBANFormat)
	}
	rem, err := ibanMod97(norm[4:] + norm[:4])
	if err != nil {
		return "", err
	}
	if rem != 1 {
		return "", fmt.Errorf("%w: ошибка контрольной суммы ISO 13616 (mod-97 != 1)", ErrIBANChecksum)
	}
	return norm, nil
}

// ResolveIBAN validates rawIBAN and looks up the matching family member and currency denom.
func ResolveIBAN(rawIBAN string, users []User, denoms []string) (*ResolvedIBAN, error) {
	norm, err := ValidateIBAN(rawIBAN)
	if err != nil {
		return nil, err
	}
	orderedDenoms := normalizeFamilyDenoms(denoms)
	for _, u := range users {
		for _, denom := range orderedDenoms {
			derived, dErr := DeriveIBAN(u.WalletAddr, denom)
			if dErr != nil {
				continue
			}
			if derived == norm {
				return &ResolvedIBAN{
					IBAN:          norm,
					IBANFormatted: FormatIBAN(norm),
					UserID:        u.ID,
					DisplayName:   u.DisplayName,
					Role:          u.Role,
					WalletAddr:    u.WalletAddr,
					WalletAddrHex: appparams.TryBech32ToEIP55(u.WalletAddr),
					Denom:         denom,
					CurrencyTag:   CurrencyTagFromDenom(denom),
				}, nil
			}
		}
	}
	return nil, ErrNotFound
}

// normalizeFamilyDenoms returns a deduplicated, deterministically ordered list of active family denoms
// (always including urub and ubonus, excluding technical ufct).
func normalizeFamilyDenoms(denoms []string) []string {
	seen := map[string]bool{
		DefaultRubDenom:   true,
		DefaultBonusDenom: true,
	}
	var extras []string
	for _, raw := range denoms {
		d := strings.ToLower(strings.TrimSpace(raw))
		if d == "" || d == "ufct" || seen[d] {
			continue
		}
		seen[d] = true
		extras = append(extras, d)
	}
	sort.Strings(extras)
	out := make([]string, 0, 2+len(extras))
	out = append(out, DefaultRubDenom, DefaultBonusDenom)
	out = append(out, extras...)
	return out
}
