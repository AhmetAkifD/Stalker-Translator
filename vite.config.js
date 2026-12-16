import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import darkMessiahApi from './server/darkMessiahApi.js'
import metalGearApi from './server/metalGearApi.js'
import mgs1Api from './server/mgs1Api.js'
import mgspwApi from './server/mgspwApi.js'
import gothicApi from './server/gothicApi.js'
import commonApi from './server/commonApi.js'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), darkMessiahApi(), metalGearApi(), mgs1Api(), mgspwApi(), gothicApi(), commonApi()],
})
