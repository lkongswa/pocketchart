const path = require('path');
const webpack = require('webpack');
const HtmlWebpackPlugin = require('html-webpack-plugin');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');

const isDev = process.env.NODE_ENV !== 'production';

/**
 * The built-in PDF viewer (pdf.js) loads its worker, image decoders (wasm) and the 14 standard
 * PDF fonts as separate files at run time. Copy them next to bundle.js so nothing is ever
 * fetched from the internet.
 */
class CopyPdfjsAssetsPlugin {
  apply(compiler) {
    compiler.hooks.thisCompilation.tap('CopyPdfjsAssetsPlugin', (compilation) => {
      compilation.hooks.processAssets.tap(
        { name: 'CopyPdfjsAssetsPlugin', stage: webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL },
        () => {
          const fs = require('fs');
          const root = path.dirname(require.resolve('pdfjs-dist/package.json'));
          const add = (from, to) => compilation.emitAsset(to, new webpack.sources.RawSource(fs.readFileSync(from)));
          add(path.join(root, 'legacy', 'build', 'pdf.worker.min.mjs'), 'pdfjs/pdf.worker.min.mjs'); // legacy = polyfilled for Electron's Chromium
          for (const dir of ['wasm', 'standard_fonts']) {
            for (const f of fs.readdirSync(path.join(root, dir))) {
              if (/^LICENSE|^quickjs/.test(f)) continue; // quickjs = scripts inside PDFs, which we never run
              add(path.join(root, dir, f), `pdfjs/${dir}/${f}`);
            }
          }
        },
      );
    });
  }
}

module.exports = {
  mode: isDev ? 'development' : 'production',
  entry: './src/renderer/index.tsx',
  target: 'web',
  output: {
    path: path.resolve(__dirname, 'dist/renderer'),
    filename: 'bundle.js',
    clean: true,
  },
  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.jsx'],
    alias: {
      '@shared': path.resolve(__dirname, 'src/shared'),
      '@renderer': path.resolve(__dirname, 'src/renderer'),
    },
  },
  module: {
    rules: [
      {
        test: /\.tsx?$/,
        use: 'ts-loader',
        exclude: /node_modules/,
      },
      {
        test: /\.css$/,
        use: [
          isDev ? 'style-loader' : MiniCssExtractPlugin.loader,
          'css-loader',
          'postcss-loader',
        ],
      },
    ],
  },
  plugins: [
    new webpack.DefinePlugin({
      global: 'globalThis',
    }),
    new HtmlWebpackPlugin({
      template: './src/renderer/index.html',
    }),
    new CopyPdfjsAssetsPlugin(),
    ...(!isDev
      ? [new MiniCssExtractPlugin({ filename: 'styles.css' })]
      : []),
  ],
  devServer: {
    port: 3000,
    hot: true,
    static: {
      directory: path.join(__dirname, 'dist/renderer'),
    },
  },
  devtool: isDev ? 'eval-source-map' : false,
};
