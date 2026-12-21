/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}'
  ],
  theme: {
    extend: {
      colors: {
        // Fundos neutros clínicos (branco nas áreas principais, cinza frio sutil no secundário)
        canvas: {
          DEFAULT: '#F5F7FA',
          subtle: '#EEF2F6',
          border: '#E2E8F0'
        },
        // Tipografia neutra de alto contraste
        ink: {
          DEFAULT: '#0F172A',
          soft: '#334155',
          muted: '#64748B'
        },
        // Azul profundo institucional (identidade, navegação ativa, ações primárias)
        brand: {
          50: '#F0F5FA',
          100: '#DCE8F4',
          200: '#BBD3EA',
          500: '#255885',
          600: '#1B456B',
          700: '#163A5F',
          800: '#0F2942',
          900: '#0A1D30',
          950: '#061320'
        },
        // Verde suave para saúde (status clínico, fontes revisadas, confirmações)
        health: {
          50: '#EDF7F2',
          100: '#D4EDE1',
          200: '#AADBC5',
          500: '#2A8C68',
          600: '#1F7A5C',
          700: '#176149',
          800: '#124D3A'
        },
        // Acento discreto reservado exclusivamente para privacidade Categoria B / avisos
        vault: {
          50: '#FBF7EE',
          100: '#F4E9D2',
          200: '#E5CFA2',
          600: '#9A6700',
          700: '#7C5200'
        }
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif']
      },
      boxShadow: {
        // Sombras mínimas reservadas a camadas flutuantes (modais, popovers, toasts)
        xs: '0 1px 2px rgba(15, 23, 42, 0.05)',
        overlay:
          '0 0 0 1px rgba(15, 23, 42, 0.06), 0 8px 24px -6px rgba(15, 23, 42, 0.14), 0 2px 6px -1px rgba(15, 23, 42, 0.06)'
      },
      keyframes: {
        'modal-in': {
          '0%': { opacity: '0', transform: 'scale(0.97) translateY(4px)' },
          '100%': { opacity: '1', transform: 'scale(1) translateY(0)' }
        },
        'drawer-in': {
          '0%': { opacity: '0', transform: 'translateX(-14px)' },
          '100%': { opacity: '1', transform: 'translateX(0)' }
        },
        'toast-in': {
          '0%': { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' }
        }
      },
      animation: {
        'modal-in': 'modal-in 180ms cubic-bezier(0.23, 1, 0.32, 1) both',
        'drawer-in': 'drawer-in 200ms cubic-bezier(0.23, 1, 0.32, 1) both',
        'toast-in': 'toast-in 160ms cubic-bezier(0.23, 1, 0.32, 1) both'
      }
    }
  },
  plugins: []
};
