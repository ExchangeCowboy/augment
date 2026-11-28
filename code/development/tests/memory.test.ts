import './remember.test.ts';
import {test} from 'node:test';import assert from 'node:assert/strict';import {parseConfig} from '../../app/config.ts';
test('old indexing settings reject rather than fallback',()=>{for(const value of [{memory:{}},{tools:{recall:true}},{tools:{memory_indexer:true}},{tools:{search_history:true}}])assert.throws(()=>parseConfig(value));assert.equal(parseConfig({tools:{remember:false}}).tools.remember,false);});
