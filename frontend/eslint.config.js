import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

// The class names behind src/components/ui. Outside that folder, screens use the components instead (<Button>,
// <Notice>, <Field>...), so every button and message looks and behaves the same. docs/ui.md lists them.
const KIT_CLASSES = 'btn|btn-[a-z-]+|icon-btn|notice|notice-[a-z]+|state|state-[a-z]+|seg|switch|field|field-label|input|error-text|spinner|skel|skel-[a-z]+|sheet-list|sheet-item|page-head|page-title|page-sub|dot'
const KIT_CLASS = `/(^|\\s)(${KIT_CLASSES})(\\s|$)/`
const message = 'Use the component from src/components/ui instead of this class (see docs/ui.md).'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    // shadcn's API exports a few helpers next to its components (badgeVariants, useSidebar, useFormField...). They
    // change rarely, so losing fast refresh for those files is fine.
    files: ['src/components/ui/**/*.tsx'],
    rules: {
      'react-refresh/only-export-components': 'off',
    },
  },
  {
    files: ['src/**/*.tsx'],
    ignores: ['src/components/ui/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: `JSXAttribute[name.name='className'] Literal[value=${KIT_CLASS}]`, message },
        { selector: `JSXAttribute[name.name='className'] TemplateElement[value.raw=${KIT_CLASS}]`, message },
      ],
    },
  },
])
