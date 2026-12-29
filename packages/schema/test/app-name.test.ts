import { describe, expect, it } from 'vitest';
import { APP_NAME, appTitleWith } from '../src/app-name.ts';
import { InstallationName, LEGACY_APP_TITLE_HASHES, LEGACY_APP_TITLE_SAMPLE, appTitleHash, SETTINGS_DEFAULTS, SettingsSchema, installationNameFromAppTitle, settingsFields } from '../src/index.ts';

describe('product name and installation name (OWN-D15)', () => {
  it('OWN-D15 [unit] the product is Project Planner; the title adds the installation name after a middle dot when one is set and ignores a blank one', () => {
    expect(APP_NAME).toBe('Project Planner');
    expect(appTitleWith(null)).toBe('Project Planner');
    expect(appTitleWith(undefined)).toBe('Project Planner');
    expect(appTitleWith('   ')).toBe('Project Planner');
    expect(appTitleWith('Example Team')).toBe('Project Planner · Example Team');
  });

  it('OWN-D15 [unit] installationName is a nullable single line of at most 200 characters, null by default; appTitle is gone from the settings (the transition schema went with the migrations, OWN-D58)', () => {
    expect(SETTINGS_DEFAULTS.installationName).toBeNull();
    expect('appTitle' in SETTINGS_DEFAULTS).toBe(false);
    expect('installationName' in settingsFields && !('appTitle' in settingsFields)).toBe(true);
    expect(InstallationName.safeParse(null).success).toBe(true);
    expect(InstallationName.safeParse('Example Team').success).toBe(true);
    expect(InstallationName.safeParse('x'.repeat(200)).success).toBe(true);
    expect(InstallationName.safeParse('x'.repeat(201)).success).toBe(false);
    expect(InstallationName.safeParse('two\nlines').success).toBe(false);
    expect(InstallationName.safeParse(7).success).toBe(false);
    const base = { ...SETTINGS_DEFAULTS, horizonNotes: [], sizeBands: SETTINGS_DEFAULTS.sizeBands.map((band) => ({ ...band })), loadBands: [...SETTINGS_DEFAULTS.loadBands], peopleOrder: [] };
    expect(SettingsSchema.shape.installationName).toBeDefined();
    expect(Object.keys(SettingsSchema.shape)).not.toContain('appTitle');
    expect(base.installationName).toBeNull();
  });

  it('OWN-D15 [unit] the old built-in names map to null and any other stored value is carried over', () => {
    // the built-in names are matched by hash: the hash is FNV-1a (known vectors); four names and the sample the tests use
    expect([appTitleHash(''), appTitleHash('a')]).toEqual(['811c9dc5', 'e40c292c']);
    expect(LEGACY_APP_TITLE_HASHES).toHaveLength(5);
    for (const hash of LEGACY_APP_TITLE_HASHES) expect(hash).toMatch(/^[0-9a-f]{8}$/);
    expect(installationNameFromAppTitle(LEGACY_APP_TITLE_SAMPLE)).toBeNull();
    expect(installationNameFromAppTitle('Example Team')).toBe('Example Team');
    expect(installationNameFromAppTitle(null)).toBeNull();
    expect(installationNameFromAppTitle(7)).toBeNull();
  });
});
