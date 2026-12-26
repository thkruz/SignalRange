import { isBuiltIn, isNameHidden } from '@app/graphics/graphics-check';
import { expect, it } from 'vitest';

it.each([
  ['ANGLE (Intel, Intel(R) Graphics (0x00007D45) Direct3D11 vs_5_0 ps_5_0, D3D11)', true],
  ['ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x000046A6) Direct3D11 vs_5_0 ps_5_0, D3D11)', true],
  ['ANGLE (Intel, Intel(R) Arc(TM) 140V GPU (0x000064A0) Direct3D11 vs_5_0 ps_5_0, D3D11)', true],
  ['Intel(R) HD Graphics 400, or similar', true],
  ['ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001681) Direct3D11 vs_5_0 ps_5_0, D3D11)', true],
  ['ANGLE (AMD, AMD Radeon 780M Graphics (0x000015BF) Direct3D11 vs_5_0 ps_5_0, D3D11)', true],
  ['Mali-G78', true],
  ['ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics (0x000056A0) Direct3D11 vs_5_0 ps_5_0, D3D11)', false],
  ['ANGLE (Intel, Intel(R) Arc(TM) B580 Graphics (0x0000E20B) Direct3D11 vs_5_0 ps_5_0, D3D11)', false],
  ['ANGLE (AMD, AMD Radeon RX 6600M (0x000073FF) Direct3D11 vs_5_0 ps_5_0, D3D11)', false],
  ['ANGLE (NVIDIA, NVIDIA GeForce RTX 4090 (0x00002684) Direct3D11 vs_5_0 ps_5_0, D3D11)', false],
  ['Apple M2', false],
  ['', false],
])('%s', (renderer, expected) => {
  expect(isBuiltIn(renderer)).toBe(expected);
  expect(isNameHidden(renderer)).toBe(renderer === '');
});

it.each(['Brave', 'WebKit WebGL', 'Generic Renderer'])('does not take "%s" for the name of a card', (renderer) => {
  expect(isNameHidden(renderer)).toBe(true);
});
