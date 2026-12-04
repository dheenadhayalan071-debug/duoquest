/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: 'rgb(var(--c-ink) / <alpha-value>)',
        surface: 'rgb(var(--c-surface) / <alpha-value>)',
        card: 'rgb(var(--c-card) / <alpha-value>)',
        primary: 'rgb(var(--c-primary) / <alpha-value>)',
        violet: 'rgb(var(--c-violet) / <alpha-value>)',
        cyan: 'rgb(var(--c-cyan) / <alpha-value>)',
        coral: 'rgb(var(--c-coral) / <alpha-value>)',
        sunny: 'rgb(var(--c-sunny) / <alpha-value>)',
        mint: 'rgb(var(--c-mint) / <alpha-value>)',
        muted: 'rgb(var(--c-muted) / <alpha-value>)',
        line: 'rgb(var(--c-line) / <alpha-value>)',
      },
      fontFamily: {
        display: ['"Baloo 2 Variable"', 'system-ui', 'sans-serif'],
        body: ['"Nunito Variable"', 'system-ui', 'sans-serif'],
      },
      borderRadius: {
        blob: '1.75rem',
      },
      boxShadow: {
        pop: '0 10px 30px -12px rgb(var(--c-primary) / 0.35)',
        card: '0 6px 24px -10px rgb(15 10 60 / 0.25)',
      },
      keyframes: {
        'pop-in': {
          '0%': { transform: 'scale(0.85)', opacity: '0' },
          '70%': { transform: 'scale(1.04)', opacity: '1' },
          '100%': { transform: 'scale(1)', opacity: '1' },
        },
        'float-y': {
          '0%,100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-10px)' },
        },
        'slide-up': {
          '0%': { transform: 'translateY(16px)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-400px 0' },
          '100%': { backgroundPosition: '400px 0' },
        },
      },
      animation: {
        'pop-in': 'pop-in 0.35s cubic-bezier(.2,.9,.3,1.2) both',
        'float-y': 'float-y 5s ease-in-out infinite',
        'slide-up': 'slide-up 0.3s ease-out both',
      },
    },
  },
  plugins: [],
};
