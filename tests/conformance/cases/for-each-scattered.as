// for each and for-in over Arrays far longer than their elements, among
// walks over dense and holey Arrays, Vectors, Dictionaries and objects
// before and after them, inside them and around them: what each walk goes
// through and the values it reads, as the elements, keys and names change
// during it. avmshell keeps such an Array's elements, or those past its
// dense start, in a hashtable it walks in the table's order, so what a
// walk over one goes through is traced sorted.
import flash.utils.Dictionary;

dynamic class Extended extends Array
{
}

function sorted(a:Array):String
{
	a.sort();
	return a.join(",");
}

function keys(x:*):String
{
	var seen:Array = [];
	for (var k:* in x)
	{
		seen.push(k);
	}

	return seen.join(",");
}

function values(x:*):String
{
	var seen:Array = [];
	for each (var v:* in x)
	{
		seen.push(v);
	}

	return seen.join(",");
}

function sortedKeys(x:*):String
{
	var seen:Array = [];
	for (var k:* in x)
	{
		seen.push(k);
	}

	return sorted(seen);
}

function sortedValues(x:*):String
{
	var seen:Array = [];
	for each (var v:* in x)
	{
		seen.push(v);
	}

	return sorted(seen);
}

function dense(n:int):Array
{
	var a:Array = [];
	for (var i:int = 0; i < n; i++)
	{
		a.push(i);
	}

	return a;
}

function spread(n:int, gap:int, from:int):Array
{
	var a:Array = [];
	for (var i:int = 0; i < n; i++)
	{
		a[from + i * gap] = i;
	}

	return a;
}

// Dense and holey Arrays, before any walk over a scattered one and after.
var small:Array = dense(5);
var holey:Array = dense(12);
delete holey[0];
delete holey[4];
delete holey[5];
var long:Array = dense(1500);
delete long[700];
trace("before", values(small), values(holey), keys(holey), values(long).length);

var far:Array = spread(6, 100000, 0);
trace("far", sortedKeys(far), sortedValues(far));
var late:Array = spread(5, 50000, 7);
trace("late", sortedKeys(late), sortedValues(late));
trace("after", values(small), values(holey), keys(holey), values(long).length);

// Elements set over holes of a scattered Array before a walk, and values
// replaced: each walk reads the values as they are.
far[3] = "three";
far[100000] = "one";
trace("filled", sortedKeys(far), sortedValues(far));
delete far[3];
trace("emptied", sortedKeys(far), sortedValues(far));

// Deleted during a for each: the element a step gave, and one ahead.
var shrinking:Array = spread(8, 10000, 0);
var seen:Array = [];
for each (var v:* in shrinking)
{
	seen.push(v);
	delete shrinking[v * 10000];
	if (v == 2)
	{
		delete shrinking[70000];
	}
}

var each:Boolean = true;
for (var e:int = 0; e < 7; e++)
{
	each = each && seen.indexOf(e) >= 0;
}

trace("deleted", each, seen.length >= 7, shrinking.length, keys(shrinking) == "");

// Values replaced ahead at the first step of a for each are read as they
// are when reached.
var replaced:Array = spread(4, 20000, 0);
seen = [];
for each (v in replaced)
{
	if (seen.length == 0)
	{
		for (var k:* in replaced)
		{
			if (replaced[k] != v)
			{
				replaced[k] = replaced[k] + 10;
			}
		}
	}

	seen.push(v);
}

var raised:int = 0;
for each (v in seen)
{
	raised += v >= 10 ? 1 : 0;
}

trace("replaced", seen.length, raised);

// A dense start then far elements; the far ones only; sixteen holes at the
// start of an Array the engine keeps dense.
var headed:Array = dense(20);
headed[5000] = "a";
headed[9000] = "b";
trace("headed", sortedKeys(headed), values(headed).split(",").length);
var openStart:Array = dense(1200);
for (var h:int = 0; h < 20; h++)
{
	delete openStart[h];
}

trace("open start", keys(openStart).split(",").length, values(openStart).split(",")[0]);
openStart[3] = "back";
trace("open start filled", keys(openStart).split(",")[0], values(openStart).split(",")[0]);

// Walks inside walks: over a scattered Array inside one over a dense one,
// and the other way round, each step of the outer one reading its value
// after the inner one ran.
var outer:Array = [];
for each (var d:* in small)
{
	outer.push(d + ":" + sortedValues(far).length);
}

trace("dense outside", outer.join(" "));
outer = [];
for each (var f:* in far)
{
	outer.push(f + ":" + values(small));
}

trace("scattered outside", outer.sort().join(" "));

// The names after a scattered Array's elements, and an index hidden.
var named:Array = spread(3, 30000, 0);
named.label = "L";
named.size = 3;
trace("named", sortedKeys(named), sortedValues(named));
named.setPropertyIsEnumerable("30000", false);
trace("hidden", sortedKeys(named), sortedValues(named));

// A subclass, a Vector and a Dictionary after scattered walks.
var extended:Extended = new Extended();
extended[0] = "x";
extended[80000] = "y";
extended.tag = "t";
trace("extended", sortedKeys(extended), sortedValues(extended));
var vector:Vector.<int> = new <int>[4, 5, 6];
trace("vector", keys(vector), values(vector));

var key:Object = {};
var other:Object = {};
var dict:Dictionary = new Dictionary();
dict[key] = "object";
dict["s"] = "string";
dict[other] = "other";
dict[7] = "seven";
trace("dictionary", sortedValues(dict));
seen = [];
for each (v in dict)
{
	seen.push(v);
	delete dict[other];
	delete dict["s"];
}

trace("dictionary deleted", seen.length >= 2 && seen.length <= 3, seen.indexOf("object") >= 0, seen.indexOf("seven") >= 0, sortedValues(dict));
dict["s"] = "again";
dict[other] = "back";
seen = [];
for each (v in dict)
{
	seen.push(v);
	dict[key] = "changed";
	dict["s"] = "changed too";
}

trace("dictionary replaced", seen.length, sortedValues(dict));

// An object's names deleted and replaced during a for each.
var o:Object = {a: 1, b: 2, c: 3, d: 4};
seen = [];
for each (v in o)
{
	seen.push(v);
	delete o.c;
	o.d = 40;
}

trace("object", seen.length >= 3, seen.indexOf(1) >= 0, seen.indexOf(2) >= 0, sortedValues(o));
