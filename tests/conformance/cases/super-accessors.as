// Properties of the base read and written through super, as the compiler
// binds them: a setter and a getter one, two and three classes up, past
// overrides, which super never calls; a var, its value converted, and a
// const; a setter's argument converted, or refused; a base in another ABC,
// native accessors and a slot; and the names nothing is bound for. A write
// of a const or of an accessor with no setter is dropped without an error,
// as avmplus' JIT drops it.
package
{
	public class Texture
	{
		public var name:String;
		public function Texture(name:String)
		{
			this.name = name;
		}
		public function toString():String
		{
			return "texture " + name;
		}
	}
}
package
{
	public class Mesh
	{
		public const fixed:int = 1;
		public var stored:int = 2;
		public var held:Texture;
		protected var log:Array = [];
		private var _texture:Texture;
		private var _count:int;
		public function get texture():Texture
		{
			log.push("Mesh.get");
			return _texture;
		}
		public function set texture(value:Texture):void
		{
			log.push("Mesh.set " + value);
			_texture = value;
		}
		public function get count():int
		{
			return _count;
		}
		public function set count(value:int):void
		{
			log.push("Mesh.count " + value);
			_count = value;
		}
		public function get readOnly():String
		{
			return "read only";
		}
		public function set writeOnly(value:String):void
		{
			log.push("Mesh.writeOnly " + value);
		}
		public function get failing():String
		{
			throw new Error("no value");
		}
		public function set failing(value:String):void
		{
			throw new Error("no " + value);
		}
		protected function get guarded():String
		{
			return "guarded " + _count;
		}
		protected function set guarded(value:String):void
		{
			log.push("Mesh.guarded " + value);
		}
		public function method():String
		{
			return "Mesh.method";
		}
		public function drain():String
		{
			const lines:String = log.join("; ");
			log.length = 0;
			return lines;
		}
	}
}
package
{
	public class Quad extends Mesh
	{
		override public function get texture():Texture
		{
			log.push("Quad.get");
			return super.texture;
		}
		override public function set texture(value:Texture):void
		{
			log.push("Quad.set");
			super.texture = value;
		}
		override public function set count(value:int):void
		{
			log.push("Quad.count");
			super.count = value + 1;
		}
		override protected function get guarded():String
		{
			return "quad " + super.guarded;
		}
		override protected function set guarded(value:String):void
		{
			log.push("Quad.guarded");
			super.guarded = value + "!";
		}
	}
}
package
{
	public class Image extends Quad
	{
		override public function get texture():Texture
		{
			log.push("Image.get");
			return super.texture;
		}
		override public function set texture(value:Texture):void
		{
			log.push("Image.set");
			super.texture = value;
		}
		override public function method():String
		{
			return "Image.method";
		}
		// Mesh's count, inherited by Quad, which overrides its setter alone.
		public function countUp():int
		{
			super.count = super.count + 10;
			return super.count;
		}
		public function setAny(value:*):void
		{
			super.texture = value;
		}
		public function countAny(value:*):void
		{
			super.count = value;
		}
		public function guard(value:String):String
		{
			super.guarded = value;
			return super.guarded;
		}
		public function setStored(value:*):int
		{
			super.stored = value;
			return super.stored;
		}
		public function setHeld(value:*):Texture
		{
			super.held = value;
			return super.held;
		}
		public function setFixed(value:*):int
		{
			super.fixed = value;
			return super.fixed;
		}
		public function setReadOnly(value:*):String
		{
			super.readOnly = value;
			return super.readOnly;
		}
		public function getWriteOnly():*
		{
			return super.writeOnly;
		}
		public function setWriteOnly(value:*):void
		{
			super.writeOnly = value;
		}
		public function getFailing():*
		{
			return super.failing;
		}
		public function setFailing(value:*):void
		{
			super.failing = value;
		}
		public function setMethod(value:*):void
		{
			super.method = value;
		}
		public function getMethod():*
		{
			return super.method;
		}
	}
}
package
{
	// A class below the one whose methods use super: they still reach Quad's.
	public class Clip extends Image
	{
		override public function get texture():Texture
		{
			log.push("Clip.get");
			return super.texture;
		}
		override public function set texture(value:Texture):void
		{
			log.push("Clip.set");
			super.texture = value;
		}
		override public function set count(value:int):void
		{
			log.push("Clip.count");
			super.count = value * 2;
		}
	}
}
package
{
	import flash.utils.ByteArray;

	// A base in another ABC, its accessors native.
	public class Bytes extends ByteArray
	{
		public var sets:int;
		override public function set position(value:uint):void
		{
			sets++;
			super.position = value;
		}
		override public function get length():uint
		{
			return super.length + 100;
		}
		public function seek(value:*):uint
		{
			super.position = value;
			return super.position;
		}
		public function order(value:*):String
		{
			super.endian = value;
			return super.endian;
		}
		public function resize(value:*):String
		{
			super.length = value;
			return super.length + " " + length + " " + super.bytesAvailable;
		}
	}
}
package
{
	// A base in another ABC, its message a slot.
	public class Failure extends Error
	{
		public function Failure()
		{
			super("first", 7);
		}
		public function rename(value:*):String
		{
			super.message = value;
			return super.message + " " + super.errorID + " " + super.name;
		}
	}
}
class Rock
{
}

function probe(name:String, f:Function):void
{
	try
	{
		trace(name, f());
	}
	catch (e:Error)
	{
		trace(name, "threw", e.errorID, e);
	}
}

const rock:* = new Rock();
const nothing:* = undefined;
for (var i:int = 0; i < 3; i++)
{
	probe("chain " + i, function():*
		{
			const clip:Clip = new Clip();
			clip.texture = new Texture("a" + i);
			const read:Texture = clip.texture;
			return read + " | " + clip.drain();
		});
	probe("chain null " + i, function():*
		{
			const image:Image = new Image();
			image.texture = null;
			return image.texture + " | " + image.drain();
		});
	probe("from the middle " + i, function():*
		{
			const clip:Clip = new Clip();
			return clip.countUp() + " " + clip.count + " | " + clip.drain();
		});
	probe("own class " + i, function():*
		{
			const image:Image = new Image();
			return image.countUp() + " | " + image.drain();
		});
	probe("setter untyped " + i, function():*
		{
			const image:Image = new Image();
			image.setAny(new Texture("b"));
			image.setAny(nothing);
			return image.texture + " | " + image.drain();
		});
	probe("setter wrong " + i, function():*
		{
			const image:Image = new Image();
			image.setAny(rock);
			return image.drain();
		});
	probe("setter converts " + i, function():*
		{
			const image:Image = new Image();
			image.countAny("41");
			image.countAny(2.9);
			image.countAny(nothing);
			image.countAny({valueOf: function():*
					{
						return 6;
					}
				});
			return image.count + " | " + image.drain();
		});
	probe("protected " + i, function():*
		{
			const clip:Clip = new Clip();
			return clip.guard("g") + " | " + clip.drain();
		});
	probe("var " + i, function():*
		{
			const image:Image = new Image();
			return image.setStored("7") + " " + image.setStored(2.9) + " " + image.setStored(nothing) + " " + image.stored;
		});
	probe("var of a class " + i, function():*
		{
			const image:Image = new Image();
			return image.setHeld(new Texture("c")) + " " + image.setHeld(nothing) + " " + image.setHeld(null);
		});
	probe("var of a class wrong " + i, function():*
		{
			return new Image().setHeld(rock);
		});
	probe("const " + i, function():*
		{
			const image:Image = new Image();
			return image.setFixed(5) + " " + image.fixed;
		});
	probe("read only " + i, function():*
		{
			const image:Image = new Image();
			return image.setReadOnly("x") + " " + image.readOnly;
		});
	probe("write only read " + i, function():*
		{
			return new Image().getWriteOnly();
		});
	probe("write only " + i, function():*
		{
			const image:Image = new Image();
			image.setWriteOnly(12);
			image.setWriteOnly(null);
			image.setWriteOnly(nothing);
			return image.drain();
		});
	probe("getter throws " + i, function():*
		{
			return new Image().getFailing();
		});
	probe("setter throws " + i, function():*
		{
			new Image().setFailing(3);
			return "set";
		});
	probe("method write " + i, function():*
		{
			new Image().setMethod(1);
			return "set";
		});
	probe("method read " + i, function():*
		{
			const image:Image = new Image();
			const f:Function = image.getMethod();
			return f() + " " + image.method();
		});
	probe("native accessors " + i, function():*
		{
			const b:Bytes = new Bytes();
			b.writeInt(1);
			b.writeInt(2);
			b.position = 3;
			return b.seek("5") + " " + b.seek(2.9) + " " + b.seek(-1) + " " + b.sets + " " + b.length;
		});
	probe("native setter checks " + i, function():*
		{
			const b:Bytes = new Bytes();
			return b.order("littleEndian") + " " + b.order("sideways");
		});
	probe("native setter null " + i, function():*
		{
			return new Bytes().order(null);
		});
	probe("native length " + i, function():*
		{
			const b:Bytes = new Bytes();
			return b.resize("6") + " | " + b.resize(1.5);
		});
	probe("slot in another ABC " + i, function():*
		{
			const f:Failure = new Failure();
			return f.rename("second") + " | " + f.rename(null) + " | " + f.rename(12) + " | " + f.message;
		});
}
