import { describe, it, expect } from 'vitest';
import fixture from './fixtures/category_model.json';
import { INCOME_WORDS, trainCategoryModel, learnCategory, predictCategory, DEFAULT_SPEND_CATEGORIES } from '../src/index.js';
import { CATEGORY_WORDS } from '../src/categoryModel.js';

const now = Date.parse(fixture.now);
const pick = (model, name) => predictCategory(model, name)?.category ?? null;

describe('category model', () => {
  it.each([['learned', fixture.entries], ['wordsOnly', []]])('gives the answers the Android copy gives too: %s', (key, entries) => {
    const model = trainCategoryModel(entries, { now });
    expect(model.needed).toBe(fixture[key].needed);
    expect(model.checks).toHaveLength(fixture[key].checks);
    for (const a of fixture[key].answers) {
      const got = predictCategory(model, a.name);
      expect([a.name, got?.category ?? null, got?.from ?? null]).toEqual([a.name, a.category, a.from]);
      if (got) expect(got.confidence).toBeCloseTo(a.confidence, 5);
    }
  });

  it('starts from the built-in words and stays quiet when unsure', () => {
    const model = trainCategoryModel([], { now });
    expect(pick(model, 'Uber to office')).toBe('Travel');
    expect(pick(model, 'Movie tickets')).toBe('Entertainment');
    expect(pick(model, 'Gift for Priya')).toBeNull();
    expect(pick(model, '')).toBeNull();
    expect(Object.keys(CATEGORY_WORDS)).toEqual(DEFAULT_SPEND_CATEGORIES);
  });

  it('learns a category of the user\'s own and carries it to new descriptions', () => {
    const model = trainCategoryModel([], { now });
    expect(pick(model, 'Cat collar')).not.toBe('Pets');
    ['Cat food', 'Cat litter', 'Vet for cat'].forEach((name) => learnCategory(model, { name, category: 'Pets', at: now }));
    expect(pick(model, 'Cat collar')).toBe('Pets');
  });

  it('takes a correction at once, and new habits outweigh the built-in words', () => {
    const model = trainCategoryModel([{ name: 'Green Mart', category: 'Food', at: now }], { now });
    learnCategory(model, { name: 'green  mart', category: 'Shopping', at: now });
    expect(pick(model, 'Green Mart')).toBe('Shopping');
    ['Petrol', 'Petrol Activa', 'Petrol full tank', 'Bike petrol'].forEach((name) => learnCategory(model, { name, category: 'Bike', at: now }));
    expect(pick(model, 'Petrol today')).toBe('Bike');
  });

  it('learns income sources from their own words, never the salary', () => {
    const model = trainCategoryModel([
      { name: 'Tuition for Anu', category: 'Tuition', at: now }, { name: 'Tuition fees March', category: 'Tuition', at: now }, { name: 'Pay', category: 'Salary', at: now }
    ], { now, words: INCOME_WORDS });
    expect(pick(model, 'Client project')).toBe('Freelance');
    expect(pick(model, 'Tuition April')).toBe('Tuition');
    expect(pick(model, 'Pay')).toBeNull();
    expect(pick(model, 'Lunch')).not.toBe('Food');
  });

  it('learns nothing from entries left under Other', () => {
    const model = trainCategoryModel([{ name: 'Blob', category: 'Other', at: now }, { name: 'Blob two', category: 'General', at: now }], { now });
    expect(pick(model, 'Blob')).toBeNull();
    expect(model.categories.has('other')).toBe(false);
  });

  it('asks for more certainty when its guesses for this person were often wrong', () => {
    // Descriptions that say nothing about the category
    const noise = Array.from({ length: 60 }, (_, i) => ({ name: `Lunch ${String.fromCharCode(97 + (i % 26), 97 + ((i * 7) % 26))}`, category: DEFAULT_SPEND_CATEGORIES[(i * i + 3 * i) % 5], at: now }));
    expect(trainCategoryModel(noise, { now }).needed).toBeGreaterThan(0.5);
  });

  it('builds from a thousand entries quickly', () => {
    const many = Array.from({ length: 1000 }, (_, i) => ({ name: `Shop ${i} item ${i % 37}`, category: DEFAULT_SPEND_CATEGORIES[i % 6], at: now }));
    const start = performance.now();
    trainCategoryModel(many, { now });
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
