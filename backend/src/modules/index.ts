import { cryptoModule } from './crypto';
import { fxModule } from './fx';
import { ModuleRegistry } from './registry';

// Add new plug-in modules here, then enable their id with ENABLED_MODULES.
export function createRegistry(): ModuleRegistry {
  return new ModuleRegistry().register(fxModule).register(cryptoModule);
}
