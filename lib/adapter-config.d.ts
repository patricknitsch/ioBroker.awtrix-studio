// This file extends the AdapterConfig type from "@iobroker/types"
// using the actual properties present in io-package.json
// in order to provide typings for adapter.config properties

import { native } from '../io-package.json';

/** One clock of the instance settings. */
interface ClockConfig {
	enabled?: boolean;
	name?: string;
	prefix?: string;
}

type _AdapterConfig = Omit<typeof native, 'clocks' | 'mqttMode' | 'mqttLoginSource' | 'httpLoginSource'> & {
	mqttMode: 'client' | 'server';
	mqttLoginSource: 'manual' | 'credential';
	httpLoginSource: 'manual' | 'credential';
	clocks: ClockConfig[];
};

// Augment the globally declared type ioBroker.AdapterConfig
declare global {
	namespace ioBroker {
		interface AdapterConfig extends _AdapterConfig {
			// Do not enter anything here!
		}
	}
}

// this is required so the above AdapterConfig is found by TypeScript / type checking
export {};