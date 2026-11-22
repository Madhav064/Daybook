// Lets the app use the shared calendar logic in packages/core.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const coreRoot = path.resolve(projectRoot, '../../packages/core');

const config = getDefaultConfig(projectRoot);
config.watchFolders = [coreRoot];
config.resolver.extraNodeModules = { '@daybook/core': coreRoot };
// Only this app's node_modules, so there's exactly one copy of React.
config.resolver.nodeModulesPaths = [path.resolve(projectRoot, 'node_modules')];

module.exports = config;
