import type { Config } from 'tailwindcss'
import colors from 'tailwindcss/colors'

// The Rejecta design: lavender paper, plum and purple, a coral accent, serif headings.
const neutral = {
  50: '#f7f5fb', 100: '#f0ecf7', 200: '#eae5f2', 300: '#dbd4e8', 400: '#a49cb8', 500: '#746a8a',
  600: '#574d6c', 700: '#463c5b', 800: '#30263f', 900: '#241a33', 950: '#170f22',
}
// 600 is the plum of solid buttons, 700 the purple of links, active tabs and button hover.
const primary = {
  50: '#f8f5fd', 100: '#f1ebfc', 200: '#e2d6fa', 300: '#c3a5ff', 400: '#a585e8', 500: '#7c56c8',
  600: '#321e46', 700: '#551eaa', 800: '#431788', 900: '#321e46', 950: '#1f1230',
}

const sans = ['system-ui', '-apple-system', '"Segoe UI"', 'Roboto', 'Helvetica', 'Arial', 'sans-serif']
const serif = ['"Iowan Old Style"', '"Palatino Linotype"', '"Book Antiqua"', 'Palatino', 'Georgia', 'serif']
const mono = ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace']

const green = { ...colors.green, 50: '#e7f5ee', 500: '#2e9e6e', 600: '#278a5f', 700: '#1f7450' }
const amber = { ...colors.amber, 50: '#fbf1dd', 500: '#c0871b', 600: '#a67416', 700: '#8c6111' }
const red = { ...colors.red, 50: '#fbeae6', 500: '#d8503a', 600: '#c4432e', 700: '#a93823' }

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        primary,
        coral: { DEFAULT: '#ff785a', dark: '#c2452a', ink: '#2a120b' },
        plum: '#321e46',
        lav: { DEFAULT: '#c3a5ff', bg: '#f1ebfc' },
        cream: '#fbfaf4',
        paper: '#f7f5fb',
        green,
        emerald: green,
        amber,
        red,
        // Existing gray/stone classes use the design's neutrals; sky and purple tags use its purples.
        gray: neutral,
        stone: neutral,
        sky: primary,
        purple: { ...colors.violet, 50: '#f1ebfc', 700: '#551eaa', 800: '#431788', 900: '#321e46' },
      },
      backgroundImage: { brand: 'linear-gradient(90deg, #ff785a, #c3a5ff)' },
      fontFamily: { sans, serif, mono },
      maxWidth: { wrap: '75rem' },
      borderRadius: { lg: '0.625rem', xl: '1rem' },
    },
  },
  plugins: [],
} satisfies Config
