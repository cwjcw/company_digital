module.exports = {
  moduleFileExtensions: ["js", "json", "ts"],
  rootDir: "src",
  testRegex: ".*\\.spec\\.ts$",
  transform: { "^.+\\.(t|j)s$": ["ts-jest", { tsconfig: "tsconfig.json" }] },
  moduleNameMapper: {
    "^@tracker/shared$": "<rootDir>/../../../packages/shared/src/index.ts",
    "^@kdos/contracts$": "<rootDir>/../../../packages/contracts/src/index.ts",
    "^@kdos/permissions$": "<rootDir>/../../../packages/permissions/src/index.ts",
    "^@kdos/workflow-sdk$": "<rootDir>/../../../packages/workflow-sdk/src/index.ts"
  },
  collectCoverageFrom: ["**/*.(t|j)s"],
  coverageDirectory: "../coverage",
  testEnvironment: "node"
};
