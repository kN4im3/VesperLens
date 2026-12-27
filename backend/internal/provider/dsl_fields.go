package provider

import (
	_ "embed"
	"encoding/json"
	"os"
	"strings"
)

//go:embed fields.json
var embeddedFieldsJSON []byte

// FieldMappingSpec describes a cross-engine cyberspace query field and its native syntax per provider.
type FieldMappingSpec struct {
	Name      string            `json:"name"`
	Label     string            `json:"label"`
	Type      string            `json:"type"`
	Aliases   []string          `json:"aliases,omitempty"`
	Example   string            `json:"example,omitempty"`
	Platforms map[string]string `json:"platforms"`
}

// LoadFieldMappings returns the declarative cross-engine field mapping table,
// allowing external overrides via the VESPERLENS_DSL_FIELDS (or legacy CYBERLENS_DSL_FIELDS) JSON file path.
func LoadFieldMappings() ([]FieldMappingSpec, error) {
	raw := embeddedFieldsJSON
	customPath := strings.TrimSpace(os.Getenv("VESPERLENS_DSL_FIELDS"))
	if customPath == "" {
		customPath = strings.TrimSpace(os.Getenv("CYBERLENS_DSL_FIELDS"))
	}
	if customPath != "" {
		b, err := os.ReadFile(customPath)
		if err != nil {
			return nil, err
		}
		raw = b
	}
	var specs []FieldMappingSpec
	if err := json.Unmarshal(raw, &specs); err != nil {
		return nil, err
	}
	return specs, nil
}
