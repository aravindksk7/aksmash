import { describe } from 'vitest';
import { testCloseUpShots } from '../support/readableShots';

describe('spin through a real lens, spiral dots (AKS-13)', () => testCloseUpShots('spiral'));
