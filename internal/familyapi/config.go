package familyapi

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	appparams "github.com/firmachain/firmachain/app/params"
)

const (
	DefaultRubDenom   = "urub"
	DefaultUsdDenom   = "uusd"
	DefaultEurDenom   = "ueur"
	DefaultBonusDenom = "ubonus"
)

func IsCurrencyDenom(denom string) bool {
	return denom == DefaultRubDenom || denom == DefaultUsdDenom || denom == DefaultEurDenom
}

func IsSupportedRewardDenom(denom string) bool {
	return denom == DefaultBonusDenom || IsCurrencyDenom(denom)
}

func IsFamilyDenom(denom string) bool {
	return IsSupportedRewardDenom(denom)
}

type Config struct {
	ListenAddr         string
	DataDir            string
	DBPath             string
	WebDir             string
	WasmPath           string
	ChainID            string
	AddressPrefix      string
	ChainRPCURL        string
	ChainRESTURL       string
	BootstrapKeyFile   string
	BootstrapPrivHex   string
	WalletMasterKey    string
	FamilyTimezone     string
	SessionTTL         time.Duration
	CookieSecure       bool
	GoogleClientID     string
	GoogleClientSecret string
	GoogleRedirectURL  string
	GoogleAuthURL      string
	GoogleTokenURL     string
	GoogleUserInfoURL  string
	IndexerInterval    time.Duration
}

func LoadConfigFromEnv() (Config, error) {
	addressPrefix, err := appparams.ResolveAddressPrefixFromEnv(appparams.DefaultFamilyBankAddressPrefix)
	if err != nil {
		return Config{}, err
	}
	dataDir := envOr("DATA_DIR", "/var/lib/family-api")
	dbPath := envOr("DB_PATH", filepath.Join(dataDir, "family-api.db"))
	sessionHours := envInt("SESSION_TTL_HOURS", 168)
	if sessionHours <= 0 {
		sessionHours = 168
	}
	idxMs := envInt("INDEXER_INTERVAL_MS", 3000)
	if idxMs < 500 {
		idxMs = 500
	}

	return Config{
		ListenAddr:         envOr("LISTEN_ADDR", ":8080"),
		DataDir:            dataDir,
		DBPath:             dbPath,
		WebDir:             envOr("WEB_DIR", "/srv/web"),
		WasmPath:           envOr("WASM_PATH", "/usr/local/share/family-bank/family_core.wasm"),
		ChainID:            envOr("CHAIN_ID", "family-bank-1"),
		AddressPrefix:      addressPrefix,
		ChainRPCURL:        strings.TrimRight(envOr("CHAIN_RPC_URL", "http://firmachain:26657"), "/"),
		ChainRESTURL:       strings.TrimRight(envOr("CHAIN_REST_URL", "http://firmachain:1317"), "/"),
		BootstrapKeyFile:   envOr("BOOTSTRAP_KEY_FILE", "/var/lib/firmachain/bootstrap-treasury.json"),
		BootstrapPrivHex:   strings.TrimSpace(os.Getenv("BOOTSTRAP_PRIV_KEY_HEX")),
		WalletMasterKey:    strings.TrimSpace(os.Getenv("WALLET_MASTER_KEY")),
		FamilyTimezone:     envOr("FAMILY_TIMEZONE", "Europe/Moscow"),
		SessionTTL:         time.Duration(sessionHours) * time.Hour,
		CookieSecure:       strings.EqualFold(os.Getenv("COOKIE_SECURE"), "true"),
		GoogleClientID:     strings.TrimSpace(os.Getenv("GOOGLE_CLIENT_ID")),
		GoogleClientSecret: strings.TrimSpace(os.Getenv("GOOGLE_CLIENT_SECRET")),
		GoogleRedirectURL:  strings.TrimSpace(os.Getenv("GOOGLE_REDIRECT_URL")),
		GoogleAuthURL:      envOr("GOOGLE_AUTH_URL", "https://accounts.google.com/o/oauth2/v2/auth"),
		GoogleTokenURL:     envOr("GOOGLE_TOKEN_URL", "https://oauth2.googleapis.com/token"),
		GoogleUserInfoURL:  envOr("GOOGLE_USERINFO_URL", "https://openidconnect.googleapis.com/v1/userinfo"),
		IndexerInterval:    time.Duration(idxMs) * time.Millisecond,
	}, nil
}

func (c Config) GoogleEnabled() bool {
	return c.GoogleClientID != "" && c.GoogleClientSecret != "" && c.GoogleRedirectURL != ""
}

func (c Config) Location() *time.Location {
	loc, err := time.LoadLocation(c.FamilyTimezone)
	if err != nil {
		return time.UTC
	}
	return loc
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func envInt(key string, fallback int) int {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return fallback
	}
	return n
}
