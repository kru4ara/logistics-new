import { describe, it, expect } from 'vitest';
import { parseGps, formatGps, normAddress, streetQuery, isGps } from '../geo-rules';

describe('geo-rules', () => {
  it('parseGps: форматы Google Maps и ручной ввод', () => {
    expect(parseGps('52.1312, 23.5901')).toEqual({ lat: 52.1312, lng: 23.5901 });
    expect(parseGps('52,1312 23,5901')).toEqual({ lat: 52.1312, lng: 23.5901 });
    expect(parseGps('https://www.google.com/maps/place/x/@52.1312,23.5901,17z')).toEqual({ lat: 52.1312, lng: 23.5901 });
    expect(parseGps('')).toBeNull();
    expect(parseGps('Брест')).toBe('invalid');
    expect(parseGps('0, 0')).toBe('invalid');
    expect(parseGps('123.4, 23')).toBe('invalid');
    expect(parseGps('https://maps.google.com/?q=52.1312,23.5901')).toEqual({ lat: 52.1312, lng: 23.5901 });
  });
  it('formatGps и isGps', () => {
    expect(formatGps(52.1, 23.5)).toBe('52.100000, 23.500000');
    expect(formatGps(null, 1)).toBe('');
    expect(isGps(0, 0)).toBe(false);
  });
  it('normAddress: регистр и знаки не важны', () => {
    expect(normAddress('Ujrzanów 275C')).toBe(normAddress(' ujrzanów, 275 c '));
    expect(normAddress(null)).toBe('');
  });
  it('streetQuery: чистит то, что мешает поиску', () => {
    expect(streetQuery('VIA MARCO POLO N.3')).toBe('VIA MARCO POLO 3');
    expect(streetQuery('Paseo Castel Madama SN')).toBe('Paseo Castel Madama');
    expect(streetQuery('Dubrovskaya St., house 36')).toBe('Dubrovskaya 36');
    expect(streetQuery('Kleynikovsky Selsoviet, 10 (2.0 km southwest)')).toBeNull();
    expect(streetQuery('Carretera Morón - Arahal Km 3.5')).toBeNull();
    expect(streetQuery('')).toBeNull();
  });
});
