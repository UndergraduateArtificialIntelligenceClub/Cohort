import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// The app's stylesheet goes where index.html marks it (<!-- app-css -->), ahead of its first script, which writes the
// shop theme's stylesheet (public/skins/<name>.css) after it: a theme comes after the app's styles so it wins their
// ties, and so the app's style layers are set up first. Vite would put it at the end of <head>, after the theme's.
// Fails the build rather than ship themes in the wrong order.
function appCssFirst(): Plugin {
  return {
    name: 'app-css-first',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const links = html.match(/\n\s*<link rel="stylesheet"[^>]*href="\/assets\/[^"]+\.css"[^>]*>/g) ?? []
        if (!html.includes('<!-- app-css -->') || links.length === 0) {
          throw new Error("app-css-first: index.html needs <!-- app-css --> and the app's stylesheet")
        }
        for (const link of links) html = html.replace(link, '')
        return html.replace('<!-- app-css -->', links.map((link) => link.trim()).join('\n    '))
      },
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), appCssFirst()],
})
