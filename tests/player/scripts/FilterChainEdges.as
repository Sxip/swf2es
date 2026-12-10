package
{
	import flash.display.*;
	import flash.filters.*;
	import flash.geom.Matrix;

	// Filters that fill clear pixels, a colour matrix by an alpha offset
	// and a convolution by its bias, which adl fills only over the object
	// grown by the filters before them: first, then read by a blur, a drop
	// shadow or a glow; after a blur, and read by a glow; alone and first on a
	// circle, whose corners are clear; after a shadow, which grows the
	// object to one side; a strong glow at quality 3; and an alpha offset
	// after a glow, a shadow, a convolution, and a blur on a Shape. On the
	// stage, and drawn into transparent bitmaps.
	public class FilterChainEdges extends Sprite
	{
		private static const SIZE:int = 60;

		private function square(x:Number, y:Number, filters:Array, round:Boolean = false, shape:Boolean = false):DisplayObject
		{
			var s:DisplayObject = shape ? new Shape() : new Sprite();
			var g:Graphics = shape ? Shape(s).graphics : Sprite(s).graphics;
			g.beginFill(0xd04020, 1);
			if (round)
			{
				g.drawCircle(10, 10, 10);
			}
			else
			{
				g.drawRect(0, 0, 20, 20);
			}
			g.endFill();
			s.x = x;
			s.y = y;
			s.filters = filters;
			return s;
		}

		private function alphaOffset():ColorMatrixFilter
		{
			return new ColorMatrixFilter([1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 128]);
		}

		public function FilterChainEdges()
		{
			graphics.beginFill(0x808080);
			graphics.drawRect(0, 0, 320, 610);
			graphics.endFill();

			var chains:Array = [
				[alphaOffset(), new BlurFilter(6, 6, 1)],
				[alphaOffset(), new DropShadowFilter(4, 45, 0x000000, 1, 4, 4, 1, 1)],
				[new ConvolutionFilter(3, 3, [0, 0, 0, 0, 1, 0, 0, 0, 0], 1, 64, true, false), new BlurFilter(6, 6, 1)],
				[alphaOffset(), new GlowFilter(0x2060ff, 1, 6, 6, 2, 1)],
				[new BlurFilter(6, 6, 1), alphaOffset()],
				[alphaOffset()],
				[alphaOffset(), new BlurFilter(6, 6, 1)],
				[new BlurFilter(4, 4, 1), alphaOffset(), new GlowFilter(0x2060ff, 1, 6, 6, 2, 1)],
				[new BlurFilter(6, 6, 1), alphaOffset()],
				[new ConvolutionFilter(3, 3, [0, 0, 0, 0, 1, 0, 0, 0, 0], 1, 64, false, false), new BlurFilter(6, 6, 1)],
				[new DropShadowFilter(4, 45, 0x000000, 1, 4, 4, 1, 1), new ConvolutionFilter(3, 3, [0, 0, 0, 0, 1, 0, 0, 0, 0], 1, 64, false, false)],
				[new GlowFilter(0x2060ff, 1, 3.5, 3.5, 8, 3)],
				[new GlowFilter(0x2060ff, 1, 4, 4, 2, 1), alphaOffset()],
				[new DropShadowFilter(4, 45, 0x000000, 1, 4, 4, 1, 1), alphaOffset()],
				[new ConvolutionFilter(3, 3, [0, 0, 0, 0, 1, 0, 0, 0, 0], 1, 0, true, false), alphaOffset()],
				[new BlurFilter(4, 4, 1), alphaOffset()]
			];
			for (var i:int = 0; i < chains.length; i++)
			{
				var round:Boolean = i == 5 || i == 6 || i == 8;
				// A Shape's bitmap has a pixel more right and down than a Sprite's.
				var shape:Boolean = i == 15;
				addChild(square(20 + (i % 4) * 75, 20 + int(i / 4) * 150, chains[i], round, shape));
				var data:BitmapData = new BitmapData(SIZE, SIZE, true, 0);
				data.draw(square(0, 0, chains[i], round, shape), new Matrix(1, 0, 0, 1, 20, 20));
				var bitmap:Bitmap = new Bitmap(data);
				bitmap.x = (i % 4) * 75;
				bitmap.y = 90 + int(i / 4) * 150;
				addChild(bitmap);
			}
			trace("drawn");
		}
	}
}
