package familyapi

import (
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/cosmos/cosmos-sdk/types/bech32"
	appparams "github.com/firmachain/firmachain/app/params"
)

const (
	PayURLVersion       = "1"
	FamilyIBANPrefix    = "FB"
	FamilyIBANBankCode  = "FMBK"
	FamilyIBANDeriveTag = "family-bank-iban-v1:"
	MaxPayMemoRunes     = 140
	MaxPayMemoUTF8Bytes = 256
	MaxPayAmountBase    = int64(100_000_000_000) // 1,000,000,000.00 in 2-decimal units
)

var (
	customTokenRegexp = regexp.MustCompile(`^[A-Z][A-Z0-9]{2,19}$`)
	decimalAmtRegexp  = regexp.MustCompile(`^\d+(\.\d+)?$`)
	integerAmtRegexp  = regexp.MustCompile(`^[1-9]\d*$`)
)

// CurrencyMeta describes a supported Family Bank currency.
type CurrencyMeta struct {
	Code     string `json:"code"`
	Denom    string `json:"denom"`
	IBANTag  string `json:"iban_tag"`
	Decimals int    `json:"decimals"`
	Symbol   string `json:"symbol"`
	Name     string `json:"name"`
}

var builtinCurrencies = []CurrencyMeta{
	{Code: "RUB", Denom: "urub", IBANTag: "RUB0", Decimals: 2, Symbol: "₽", Name: "Семейный рубль"},
	{Code: "USD", Denom: "uusd", IBANTag: "USD0", Decimals: 2, Symbol: "$", Name: "Доллар США"},
	{Code: "EUR", Denom: "ueur", IBANTag: "EUR0", Decimals: 2, Symbol: "€", Name: "Евро"},
	{Code: "BONUS", Denom: "ubonus", IBANTag: "BONU", Decimals: 0, Symbol: "★", Name: "Детские бонусы"},
}

// BuiltinCurrencies returns a copy of the standard Family Bank currencies.
func BuiltinCurrencies() []CurrencyMeta {
	out := make([]CurrencyMeta, len(builtinCurrencies))
	copy(out, builtinCurrencies)
	return out
}

// PayURLError is a structured validation error for the payment URL scheme.
type PayURLError struct {
	Code    string `json:"code"`
	Message string `json:"error"`
}

func (e *PayURLError) Error() string {
	return e.Code + ": " + e.Message
}

func newPayErr(code, msg string) *PayURLError {
	return &PayURLError{Code: code, Message: msg}
}

// ParsedPayURL holds the normalized, validated components of a payment URL.
type ParsedPayURL struct {
	Version       string       `json:"version"`
	To            string       `json:"to"`
	RecipientType string       `json:"recipient_type"` // "bech32", "hex", or "iban"
	IBANTag       string       `json:"iban_tag,omitempty"`
	Currency      CurrencyMeta `json:"currency"`
	HasAmount     bool         `json:"has_amount"`
	Amount        string       `json:"amount,omitempty"`
	AmountRaw     int64        `json:"amount_raw,omitempty"`
	Memo          string       `json:"memo,omitempty"`
}

// BuildPayURLRequest specifies fields for building canonical payment URLs.
type BuildPayURLRequest struct {
	To       string
	Currency string
	Amount   string
	Memo     string
}

// ResolveCurrency normalizes a currency code or denom (e.g. RUB/urub, USD/uusd, EUR/ueur, BONUS/ubonus)
// and rejects technical gas token ufct/FCT.
func ResolveCurrency(raw string) (CurrencyMeta, *PayURLError) {
	u := strings.ToUpper(strings.TrimSpace(raw))
	if u == "" {
		return builtinCurrencies[0], nil
	}
	if u == "UFCT" || u == "FCT" {
		return CurrencyMeta{}, newPayErr("invalid_currency", "технический газовый токен ufct запрещён для переводов")
	}
	for _, c := range builtinCurrencies {
		if u == c.Code || strings.ToLower(u) == c.Denom {
			return c, nil
		}
	}
	// Support custom x/token symbols or denoms (e.g. GBP / ugbp) with default 2 decimals.
	low := strings.ToLower(u)
	if strings.HasPrefix(low, "u") && len(low) >= 4 {
		sym := strings.ToUpper(low[1:])
		if sym == "FCT" {
			return CurrencyMeta{}, newPayErr("invalid_currency", "технический газовый токен ufct запрещён для переводов")
		}
		if customTokenRegexp.MatchString(sym) {
			return CurrencyMeta{
				Code:     sym,
				Denom:    low,
				IBANTag:  ibanTagForCode(sym),
				Decimals: 2,
				Symbol:   sym,
				Name:     sym,
			}, nil
		}
	}
	if customTokenRegexp.MatchString(u) {
		return CurrencyMeta{
			Code:     u,
			Denom:    "u" + strings.ToLower(u),
			IBANTag:  ibanTagForCode(u),
			Decimals: 2,
			Symbol:   u,
			Name:     u,
		}, nil
	}
	return CurrencyMeta{}, newPayErr("invalid_currency", fmt.Sprintf("неподдерживаемая валюта %q", raw))
}

// CurrencyFromIBANTag resolves a builtin currency from its 4-char IBAN tag (RUB0, USD0, EUR0, BONU).
func CurrencyFromIBANTag(tag string) (CurrencyMeta, bool) {
	t := strings.ToUpper(strings.TrimSpace(tag))
	for _, c := range builtinCurrencies {
		if c.IBANTag == t {
			return c, true
		}
	}
	return CurrencyMeta{}, false
}

func ibanTagForCode(code string) string {
	u := strings.ToUpper(strings.TrimSpace(code))
	if len(u) >= 4 {
		return u[:4]
	}
	for len(u) < 4 {
		u += "0"
	}
	return u
}

// ValidateBech32AddressForPrefix verifies a lowercase Bech32 account address for prefix
// (len(prefix)+39 chars, 20-byte decoded payload, matching HRP).
func ValidateBech32AddressForPrefix(addr, prefix string) bool {
	if err := appparams.ValidateAddressPrefix(prefix); err != nil {
		return false
	}
	if len(addr) != len(prefix)+39 || addr != strings.ToLower(addr) || !strings.HasPrefix(addr, prefix+"1") {
		return false
	}
	hrp, data, err := bech32.DecodeAndConvert(addr)
	if err != nil {
		return false
	}
	return hrp == prefix && len(data) == 20
}

// ValidateBech32Address verifies a Bech32 account address against the active AddressPrefix.
func ValidateBech32Address(addr string) bool {
	return ValidateBech32AddressForPrefix(addr, ActiveAddressPrefix())
}

// DeriveFamilyIBAN deterministically derives a 24-char ISO 13616-1 / ISO 7064 mod-97 Family IBAN
// from (walletAddr, currencyOrDenom) using the canonical DeriveIBAN implementation.
func DeriveFamilyIBAN(walletAddr, currencyOrDenom string) (string, error) {
	cur, perr := ResolveCurrency(currencyOrDenom)
	if perr != nil {
		return "", perr
	}
	return DeriveIBAN(walletAddr, cur.Denom)
}

// ValidateFamilyIBAN checks format and ISO 7064 mod-97 == 1 checksum of a Family IBAN.
func ValidateFamilyIBAN(raw string) (clean string, tag string, ok bool) {
	norm, err := ValidateIBAN(raw)
	if err != nil {
		return "", "", false
	}
	return norm, norm[8:12], true
}

// FormatIBANGroups formats a 24-char IBAN into 4-character groups for display.
func FormatIBANGroups(iban string) string {
	return FormatIBAN(iban)
}

// ParseAmountForCurrency parses a positive decimal amount string strictly into int64 base units without floats.
func ParseAmountForCurrency(raw string, cur CurrencyMeta) (normalized string, base int64, perr *PayURLError) {
	a := strings.TrimSpace(raw)
	if a == "" {
		return "", 0, nil
	}
	if cur.Decimals == 0 {
		if !integerAmtRegexp.MatchString(a) {
			if decimalAmtRegexp.MatchString(a) && strings.Contains(a, ".") {
				return "", 0, newPayErr("invalid_amount_precision", fmt.Sprintf("для валюты %s допустимы только целые положительные значения", cur.Code))
			}
			return "", 0, newPayErr("invalid_amount", fmt.Sprintf("укажите целую положительную сумму для %s", cur.Code))
		}
		v, err := strconv.ParseInt(a, 10, 64)
		if err != nil || v <= 0 || v > MaxPayAmountBase {
			return "", 0, newPayErr("invalid_amount", "сумма выходит за допустимые пределы")
		}
		return a, v, nil
	}

	if !decimalAmtRegexp.MatchString(a) {
		return "", 0, newPayErr("invalid_amount", "сумма должна быть положительным десятичным числом с точкой (например, 250 или 250.50)")
	}
	parts := strings.SplitN(a, ".", 2)
	wholeStr := parts[0]
	fracStr := ""
	if len(parts) == 2 {
		fracStr = parts[1]
		if len(fracStr) > cur.Decimals {
			return "", 0, newPayErr("invalid_amount_precision", fmt.Sprintf("слишком много знаков после точки (максимум %d для %s)", cur.Decimals, cur.Code))
		}
	}
	for len(fracStr) < cur.Decimals {
		fracStr += "0"
	}
	scale := int64(1)
	for i := 0; i < cur.Decimals; i++ {
		scale *= 10
	}
	whole, err := strconv.ParseInt(wholeStr, 10, 64)
	if err != nil || whole < 0 || whole > MaxPayAmountBase/scale {
		return "", 0, newPayErr("invalid_amount", "сумма выходит за допустимые пределы")
	}
	var frac int64
	if fracStr != "" {
		frac, err = strconv.ParseInt(fracStr, 10, 64)
		if err != nil || frac < 0 {
			return "", 0, newPayErr("invalid_amount", "некорректная дробная часть суммы")
		}
	}
	total := whole*scale + frac
	if total <= 0 || total > MaxPayAmountBase {
		return "", 0, newPayErr("invalid_amount", "сумма перевода должна быть больше 0")
	}
	return a, total, nil
}

// ValidatePayMemo validates a UTF-8 payment memo (no control chars 0x00..0x1F, <= 140 runes, <= 256 bytes).
func ValidatePayMemo(raw string) (string, *PayURLError) {
	for _, r := range raw {
		if r >= 0 && r <= 0x1F {
			return "", newPayErr("invalid_memo", "подпись платежа содержит недопустимые управляющие символы")
		}
	}
	trimmed := strings.TrimSpace(raw)
	if utf8.RuneCountInString(trimmed) > MaxPayMemoRunes || len(trimmed) > MaxPayMemoUTF8Bytes {
		return "", newPayErr("invalid_memo", "подпись платежа не должна превышать 140 символов и 256 байт UTF-8")
	}
	return trimmed, nil
}

// ParsePaymentURL parses and validates all 4 equivalent forms of the unified payment URL scheme
// against the active AddressPrefix.
func ParsePaymentURL(rawInput string) (*ParsedPayURL, *PayURLError) {
	return ParsePaymentURLWithPrefix(rawInput, ActiveAddressPrefix())
}

// ParsePaymentURLWithPrefix parses and validates all 4 equivalent forms of the unified payment URL scheme
// against the specified Bech32 address prefix:
//   - http(s)://<host>[:<port>]/pay?...
//   - http(s)://<host>[:<port>]/#pay?... (or #pay?... / #/pay?...)
//   - /pay?...
//   - familybank://pay?... (or familybank:///pay?...)
func ParsePaymentURLWithPrefix(rawInput, prefix string) (*ParsedPayURL, *PayURLError) {
	if prefix == "" {
		prefix = ActiveAddressPrefix()
	}
	s := strings.TrimSpace(rawInput)
	if s == "" {
		return nil, newPayErr("empty_url", "платёжная ссылка пуста")
	}

	rawQuery, perr := extractPayRawQuery(s)
	if perr != nil {
		return nil, perr
	}

	params, perr := parseStrictQuery(rawQuery)
	if perr != nil {
		return nil, perr
	}

	version := PayURLVersion
	if v, ok := params["v"]; ok {
		v = strings.TrimSpace(v)
		if v == "" {
			v = PayURLVersion
		}
		if v != PayURLVersion {
			return nil, newPayErr("unsupported_version", fmt.Sprintf("неподдерживаемая версия платёжной ссылки v=%s (поддерживается v=1)", v))
		}
		version = v
	}

	rawTo := strings.TrimSpace(params["to"])
	if rawTo == "" {
		return nil, newPayErr("missing_recipient", "в платёжной ссылке отсутствует обязательный параметр получателя to")
	}

	var (
		recipientType string
		cleanTo       string
		ibanTag       string
	)
	if ValidateBech32AddressForPrefix(rawTo, prefix) {
		recipientType = "bech32"
		cleanTo = rawTo
	} else if strings.HasPrefix(rawTo, "0x") || strings.HasPrefix(rawTo, "0X") {
		if err := appparams.ValidateEIP55(rawTo); err != nil {
			return nil, newPayErr("invalid_recipient", fmt.Sprintf("некорректный 0x-адрес получателя (требуется строгий формат EIP-55): %v", err))
		}
		recipientType = "hex"
		cleanTo = rawTo
	} else if iban, tag, ok := ValidateFamilyIBAN(rawTo); ok {
		recipientType = "iban"
		cleanTo = iban
		ibanTag = tag
	} else {
		return nil, newPayErr("invalid_recipient", fmt.Sprintf("некорректный получатель: ожидается 0x-адрес (EIP-55), Bech32-адрес %s1... или валидный семейный IBAN (FB...)", prefix))
	}

	var cur CurrencyMeta
	rawCur := strings.TrimSpace(params["currency"])
	if recipientType == "iban" {
		ibanCur, ok := CurrencyFromIBANTag(ibanTag)
		if !ok {
			return nil, newPayErr("invalid_currency", fmt.Sprintf("неизвестный валютный тег IBAN %q", ibanTag))
		}
		if rawCur != "" {
			parsedCur, cerr := ResolveCurrency(rawCur)
			if cerr != nil {
				return nil, cerr
			}
			if parsedCur.Code != ibanCur.Code {
				return nil, newPayErr("currency_mismatch", fmt.Sprintf("валюта %s не совпадает со счётом IBAN (%s)", parsedCur.Code, ibanCur.Code))
			}
			cur = parsedCur
		} else {
			cur = ibanCur
		}
	} else {
		parsedCur, cerr := ResolveCurrency(rawCur)
		if cerr != nil {
			return nil, cerr
		}
		cur = parsedCur
	}

	var (
		hasAmount bool
		amountStr string
		amountRaw int64
	)
	if rawAmt, ok := params["amount"]; ok && strings.TrimSpace(rawAmt) != "" {
		normAmt, rawVal, aerr := ParseAmountForCurrency(rawAmt, cur)
		if aerr != nil {
			return nil, aerr
		}
		hasAmount = true
		amountStr = normAmt
		amountRaw = rawVal
	}

	memo := ""
	if rawMemo, ok := params["memo"]; ok {
		m, merr := ValidatePayMemo(rawMemo)
		if merr != nil {
			return nil, merr
		}
		memo = m
	}

	return &ParsedPayURL{
		Version:       version,
		To:            cleanTo,
		RecipientType: recipientType,
		IBANTag:       ibanTag,
		Currency:      cur,
		HasAmount:     hasAmount,
		Amount:        amountStr,
		AmountRaw:     amountRaw,
		Memo:          memo,
	}, nil
}

func extractPayRawQuery(s string) (string, *PayURLError) {
	lower := strings.ToLower(s)
	switch {
	case strings.HasPrefix(lower, "familybank://"):
		rest := strings.TrimLeft(s[len("familybank://"):], "/")
		pathPart := rest
		query := ""
		if idx := strings.IndexByte(rest, '?'); idx >= 0 {
			pathPart = rest[:idx]
			query = rest[idx+1:]
		}
		if hashIdx := strings.IndexByte(query, '#'); hashIdx >= 0 {
			query = query[:hashIdx]
		}
		if strings.ToLower(strings.TrimRight(pathPart, "/")) != "pay" {
			return "", newPayErr("invalid_path", "некорректный URI: ожидается familybank://pay?v=1&to=...")
		}
		return query, nil

	case strings.HasPrefix(lower, "http://") || strings.HasPrefix(lower, "https://"):
		u, err := url.Parse(s)
		if err != nil || u.Host == "" {
			return "", newPayErr("invalid_url", "некорректный формат URL платёжной ссылки")
		}
		frag := strings.TrimPrefix(u.Fragment, "/")
		fragLower := strings.ToLower(frag)
		if fragLower == "pay" || strings.HasPrefix(fragLower, "pay?") || strings.HasPrefix(fragLower, "pay/") {
			if idx := strings.IndexByte(frag, '?'); idx >= 0 {
				return frag[idx+1:], nil
			}
			return "", nil
		}
		cleanPath := strings.ToLower(strings.TrimRight(u.Path, "/"))
		if cleanPath == "/pay" {
			return u.RawQuery, nil
		}
		return "", newPayErr("invalid_path", "ссылка не содержит платёжного маршрута /pay или #pay")

	case strings.HasPrefix(lower, "/pay"):
		rest := s[len("/pay"):]
		if rest != "" && rest[0] != '?' && rest[0] != '/' {
			return "", newPayErr("invalid_path", "ссылка не содержит платёжного маршрута /pay")
		}
		rest = strings.TrimPrefix(rest, "/")
		if rest == "" {
			return "", nil
		}
		if rest[0] != '?' {
			return "", newPayErr("invalid_path", "ссылка не содержит платёжного маршрута /pay")
		}
		query := rest[1:]
		if hashIdx := strings.IndexByte(query, '#'); hashIdx >= 0 {
			query = query[:hashIdx]
		}
		return query, nil

	case strings.HasPrefix(lower, "#pay") || strings.HasPrefix(lower, "#/pay"):
		frag := strings.TrimPrefix(strings.TrimPrefix(s, "#"), "/")
		rest := frag[len("pay"):]
		if rest == "" {
			return "", nil
		}
		rest = strings.TrimPrefix(rest, "/")
		if rest == "" {
			return "", nil
		}
		if rest[0] != '?' {
			return "", newPayErr("invalid_path", "ссылка не содержит платёжного маршрута #pay")
		}
		return rest[1:], nil

	default:
		return "", newPayErr("invalid_path", "неподдерживаемый формат ссылки (ожидается http(s)://.../pay?..., /#pay?..., /pay?... или familybank://pay?...)")
	}
}

func parseStrictQuery(rawQuery string) (map[string]string, *PayURLError) {
	out := make(map[string]string)
	if rawQuery == "" {
		return out, nil
	}
	for _, pair := range strings.Split(rawQuery, "&") {
		if pair == "" {
			continue
		}
		kRaw, vRaw, _ := strings.Cut(pair, "=")
		k, err := url.QueryUnescape(kRaw)
		if err != nil {
			return nil, newPayErr("invalid_url", "некорректная percent-кодировка ключа параметра")
		}
		v, err := url.QueryUnescape(vRaw)
		if err != nil {
			return nil, newPayErr("invalid_url", "некорректная percent-кодировка значения параметра")
		}
		key := strings.ToLower(strings.TrimSpace(k))
		if key == "" {
			continue
		}
		if _, exists := out[key]; exists {
			return nil, newPayErr("duplicate_param", fmt.Sprintf("обнаружен дублирующийся параметр %q", key))
		}
		out[key] = v
	}
	return out, nil
}

// BuildPaymentURL constructs canonical web and custom-scheme payment URLs after strict validation
// against the active AddressPrefix.
func BuildPaymentURL(origin string, req BuildPayURLRequest) (webURL string, customURI string, perr *PayURLError) {
	return BuildPaymentURLWithPrefix(origin, ActiveAddressPrefix(), req)
}

// BuildPaymentURLWithPrefix constructs canonical web and custom-scheme payment URLs after strict validation
// against the specified Bech32 address prefix.
func BuildPaymentURLWithPrefix(origin, prefix string, req BuildPayURLRequest) (webURL string, customURI string, perr *PayURLError) {
	var parts []string
	parts = append(parts, "v="+PayURLVersion)
	parts = append(parts, "to="+url.QueryEscape(strings.TrimSpace(req.To)))
	if strings.TrimSpace(req.Currency) != "" {
		parts = append(parts, "currency="+url.QueryEscape(strings.TrimSpace(req.Currency)))
	}
	if strings.TrimSpace(req.Amount) != "" {
		parts = append(parts, "amount="+url.QueryEscape(strings.TrimSpace(req.Amount)))
	}
	if req.Memo != "" {
		parts = append(parts, "memo="+url.QueryEscape(req.Memo))
	}
	parsed, err := ParsePaymentURLWithPrefix("/pay?"+strings.Join(parts, "&"), prefix)
	if err != nil {
		return "", "", err
	}
	qParts := []string{
		"v=" + PayURLVersion,
		"to=" + url.QueryEscape(parsed.To),
		"currency=" + url.QueryEscape(parsed.Currency.Code),
	}
	if parsed.HasAmount {
		qParts = append(qParts, "amount="+url.QueryEscape(parsed.Amount))
	}
	if parsed.Memo != "" {
		qParts = append(qParts, "memo="+url.QueryEscape(parsed.Memo))
	}
	query := strings.Join(qParts, "&")
	cleanOrigin := strings.TrimRight(strings.TrimSpace(origin), "/")
	if cleanOrigin == "" {
		webURL = "/pay?" + query
	} else {
		webURL = cleanOrigin + "/pay?" + query
	}
	customURI = "familybank://pay?" + query
	return webURL, customURI, nil
}
