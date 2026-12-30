import { HardhatUserConfig } from 'hardhat/config';
import '@nomicfoundation/hardhat-toolbox';
import * as dotenv from 'dotenv';

dotenv.config();

const bscTestnetRpc =
  process.env.BSC_TESTNET_RPC_URL || 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const deployerKey = process.env.BSC_TESTNET_DEPLOYER_KEY;
const bscMainnetRpc =
  process.env.BSC_MAINNET_RPC_URL || 'https://bsc-dataseed.binance.org';
const mainnetDeployerKey = process.env.BSC_MAINNET_DEPLOYER_KEY;
const forkRpc = process.env.BSC_MAINNET_FORK_RPC?.trim();

const config: HardhatUserConfig = {
  solidity: {
    version: '0.8.24',
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
      evmVersion: 'paris',
      viaIR: false,
    },
  },
  networks: {
    hardhat: forkRpc
      ? {
          chainId: 56,
          forking: {
            url: forkRpc,
          },
        }
      : {
          chainId: 31337,
        },
    bscTestnet: {
      url: bscTestnetRpc,
      chainId: 97,
      accounts: deployerKey ? [deployerKey] : [],
    },
    bscMainnet: {
      url: bscMainnetRpc,
      chainId: 56,
      accounts: mainnetDeployerKey ? [mainnetDeployerKey] : [],
    },
  },
  paths: {
    sources: './contracts',
    tests: './test',
    cache: './cache',
    artifacts: './artifacts',
  },
  mocha: {
    timeout: 120_000,
  },
};

export default config;
