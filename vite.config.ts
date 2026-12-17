import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import swGasbol from './sw-plugin'

export default defineConfig({
  plugins: [react(), swGasbol()],
})
