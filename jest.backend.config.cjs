/** @type {import('jest').Config} */
module.exports = {
  displayName: 'backend',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/qa/jest/backend/**/*.spec.mjs'],
  transform: {
    '^.+\\.m?[jt]s$': ['babel-jest', {
      babelrc: false,
      configFile: false,
      presets: ['next/babel'],
    }],
  },
  clearMocks: true,
};
