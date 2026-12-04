import react from '@vitejs/plugin-react';

// One ES module (plus chunks) in admin/studio/select-id/, imported by the studio tab on demand.
export default {
	plugins: [react()],
	define: { 'process.env.NODE_ENV': '"production"' },
	build: {
		target: 'chrome89',
		outDir: '../admin/studio/select-id',
		emptyOutDir: true,
		lib: { entry: 'src/selectId.jsx', formats: ['es'], fileName: () => 'select-id.js' },
		chunkSizeWarningLimit: 4000,
		minify: true,
		rolldownOptions: { output: { minify: true } },
	},
};
