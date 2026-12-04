/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/renderer/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        canvas: {
          bg: '#0c0d11',
          subtle: '#12141a',
          panel: '#151821',
          card: '#1a1d28',
          cardHover: '#202432',
          hover: '#242938',
          border: '#252936',
          borderSubtle: '#1c202b',
        },
        brand: {
          50: '#f0f3ff',
          100: '#e0e7ff',
          200: '#c7d2fe',
          300: '#a5b4fc',
          400: '#818cf8',
          500: '#5e6ad2',
          600: '#4f5bbf',
          700: '#414ba3',
          800: '#343c82',
          900: '#2c3369',
        },
        status: {
          active: '#10b981',
          hold: '#f59e0b',
          expired: '#f43f5e',
          diesub: '#64748b',
        }
      },
      boxShadow: {
        'subtle': '0 1px 2px 0 rgba(0, 0, 0, 0.4)',
        'card': '0 2px 8px -2px rgba(0, 0, 0, 0.5), 0 1px 3px -1px rgba(0, 0, 0, 0.3)',
        'modal': '0 20px 40px -15px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(255, 255, 255, 0.08)',
      },
      fontFamily: {
        sans: [
          '"Plus Jakarta Sans"',
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          'sans-serif'
        ],
        mono: [
          '"JetBrains Mono"',
          '"SF Mono"',
          'Menlo',
          'Consolas',
          '"Courier New"',
          'monospace'
        ],
      }
    },
  },
  plugins: [],
}
