/** @type {import('jest').Config} */
module.exports = {
  displayName: 'frontend',
  testEnvironment: '<rootDir>/qa/jest/jsdom-environment.cjs',
  testMatch: ['<rootDir>/qa/jest/frontend/**/*.spec.[jt]s?(x)'],
  setupFilesAfterEnv: ['@testing-library/jest-dom'],
  moduleNameMapper: { '\\.(?:css|scss|sass)$': '<rootDir>/qa/jest/style-stub.cjs' },
  transform: {
    '^.+\\.(?:mjs|[jt]sx?)$': ['babel-jest', {
      babelrc: false,
      configFile: false,
      presets: [['next/babel', { 'preset-react': { runtime: 'automatic' } }]],
    }],
  },
  clearMocks: true,
};
