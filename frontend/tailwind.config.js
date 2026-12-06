/** @type {import('tailwindcss').Config} */
export default {
    content: [
        "./index.html",
        "./src/**/*.{vue,js,ts,jsx,tsx}",
    ],
    darkMode: 'class',
    theme: {
        extend: {
            colors: {
                // Primary colors (Mostrador Cálido)
                'primary': '#0f766e',
                'primary-dark': '#005c55',
                'primary-light': '#14b8a6',

                // Accent colors
                'accent-green': '#0df2aa',
                'accent-emerald': '#10b981',

                // Background colors
                'background-light': '#fdf9e9',
                'background-dark': '#12161a',

                // Surface colors
                'surface-light': '#ffffff',
                'surface-dark': '#1e232a',
            },
            fontFamily: {
                'display': ['Work Sans', 'sans-serif'],
                'body': ['Work Sans', 'sans-serif'],
                'mono': ['JetBrains Mono', 'Menlo', 'Monaco', 'Courier New', 'monospace'],
            },
            boxShadow: {
                'soft': '0 2px 8px 0 rgba(0, 0, 0, 0.04), 0 1px 2px 0 rgba(0, 0, 0, 0.02)',
                'soft-md': '0 4px 16px 0 rgba(0, 0, 0, 0.08), 0 2px 4px 0 rgba(0, 0, 0, 0.04)',
            },
            borderRadius: {
                'DEFAULT': '0.5rem',
                'lg': '0.75rem',
                'xl': '1rem',
                '2xl': '1.5rem',
                'full': '9999px',
            },
        },
    },
    plugins: [],
}
