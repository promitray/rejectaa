import type { Config } from 'tailwindcss'
import colors from 'tailwindcss/colors'

// One theme for the whole app: blue primary, blue-to-green brand gradient, cool neutrals, Inter.
const neutral = {
  50: '#f9fafb', 100: '#f2f4f7', 200: '#dde1e7', 300: '#cbd2dc', 400: '#98a2b3', 500: '#667085',
  600: '#525c6f', 700: '#3a4456', 800: '#273042', 900: '#1b2430', 950: '#121824',
}
const primary = {
  50: '#f2f8fe', 100: '#e6f0fb', 200: '#c7e0f8', 300: '#9cc4f0', 400: '#55a0ea', 500: '#2a8ae7',
  600: '#1379e3', 700: '#0f65bf', 800: '#0f5399', 900: '#11467d', 950: '#0c2c50',
}

const sans = ['"Inter Variable"', 'Inter', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif']

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        primary,
        accent: '#2bbf8f',
        // Existing gray/stone classes use the same neutrals; sky and purple tags use the theme's blue and teal.
        gray: neutral,
        stone: neutral,
        sky: primary,
        purple: colors.teal,
      },
      backgroundImage: { brand: 'linear-gradient(90deg, #1379e3, #37c58b)' },
      // Headings that ask for a serif face use the same font as everything else.
      fontFamily: { sans, serif: sans },
    },
  },
  plugins: [],
} satisfies Config
