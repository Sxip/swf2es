// `in` a Dictionary with an object key it does not have, whose string,
// looked for on the prototypes, Object.prototype.toString gives, unless
// the key's class, the key itself or a prototype before Object.prototype
// gives it another toString, or a script replaced Object.prototype's: each
// toString that runs traces, and the strings the builtin gives, "[object
// Name]" by the key's class, are put on the prototypes and taken off.
import flash.utils.Dictionary;

class Plain
{
}

class Sub extends Plain
{
}

class Declares
{
	public function toString():String
	{
		trace("  Declares.toString");
		return "declared";
	}
}

class Inherits extends Declares
{
}

class Getter
{
	public function get toString():Function
	{
		trace("  Getter.get toString");
		return function():String
		{
			return "got";
		};
	}
}

dynamic class Open
{
}

function probe(label:String, f:Function):void
{
	try
	{
		trace(label, f());
	}
	catch (e:Error)
	{
		trace(label, "error", e.errorID);
	}
}

var builtin:Function = Object.prototype.toString;

for each (var weak:Boolean in [false, true])
{
	trace(weak ? "weak" : "strong");
	var d:Dictionary = new Dictionary(weak);
	var held:Object = {};
	d[held] = 1;

	probe("object", function():*
		{
			return {} in d;
		});
	probe("plain", function():*
		{
			return new Plain() in d;
		});
	probe("sub", function():*
		{
			return new Sub() in d;
		});
	probe("declares", function():*
		{
			return new Declares() in d;
		});
	probe("inherits", function():*
		{
			return new Inherits() in d;
		});
	probe("getter", function():*
		{
			return new Getter() in d;
		});

	// The builtin's strings on the prototypes.
	Object.prototype["[object Plain]"] = 1;
	Dictionary.prototype["[object Sub]"] = 1;
	Object.prototype["declared"] = 1;
	probe("plain on Object.prototype", function():*
		{
			return new Plain() in d;
		});
	probe("sub on Dictionary.prototype", function():*
		{
			return new Sub() in d;
		});
	probe("object not there", function():*
		{
			return {} in d;
		});
	probe("declares on Object.prototype", function():*
		{
			return new Declares() in d;
		});
	delete Object.prototype["[object Plain]"];
	delete Dictionary.prototype["[object Sub]"];
	delete Object.prototype["declared"];
	probe("plain gone", function():*
		{
			return new Plain() in d;
		});
	probe("sub gone", function():*
		{
			return new Sub() in d;
		});

	// A toString on the key, on its class's prototype, and the builtin's
	// put on its class's prototype.
	var own:Open = new Open();
	own.toString = function():String
	{
		trace("  own toString");
		return "[object Object]";
	};
	probe("own", function():*
		{
			return own in d;
		});
	Plain.prototype.toString = function():String
	{
		trace("  Plain.prototype.toString");
		return "[object Plain]";
	};
	probe("plain prototype", function():*
		{
			return new Plain() in d;
		});
	probe("sub through plain prototype", function():*
		{
			return new Sub() in d;
		});
	Plain.prototype.toString = builtin;
	Object.prototype["[object Sub]"] = 1;
	probe("sub with the builtin on plain prototype", function():*
		{
			return new Sub() in d;
		});
	delete Object.prototype["[object Sub]"];
	delete Plain.prototype.toString;

	// A function's instance, its prototype an object of the builtin's, then
	// of its own toString.
	var Made:Function = function():void
	{
	};
	var made:Object = new Made();
	probe("made", function():*
		{
			return made in d;
		});
	Made.prototype.toString = function():String
	{
		trace("  Made.prototype.toString");
		return "made";
	};
	probe("made with toString", function():*
		{
			return made in d;
		});

	// Object.prototype.toString replaced, taken away, and put back.
	Object.prototype.toString = function():String
	{
		trace("  replaced toString");
		return "[object Object]";
	};
	probe("object replaced", function():*
		{
			return {} in d;
		});
	probe("plain replaced", function():*
		{
			return new Plain() in d;
		});
	probe("held replaced", function():*
		{
			return held in d;
		});
	delete Object.prototype.toString;
	probe("object without toString", function():*
		{
			return {} in d;
		});
	Object.prototype.toString = builtin;
	probe("object restored", function():*
		{
			return {} in d;
		});
	probe("plain restored", function():*
		{
			return new Plain() in d;
		});
}
