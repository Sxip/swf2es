package
{
	import flash.display.Sprite;
	import flash.text.TextField;
	import flash.text.TextFormat;

	public class TextFieldMarkup extends Sprite
	{
		public function TextFieldMarkup()
		{
			for each (var order:String in ["h", "hw", "wh"])
			{
				var t:TextField = field();
				t.autoSize = "left";
				t.text = "abc";
				for (var i:int = 0; i < order.length; i++)
				{
					if (order.charAt(i) == "w")
					{
						t.width = 100;
					}
					else
					{
						t.height = 35;
					}
				}
				t.autoSize = "none";
				trace(order, t.width, t.height);
			}

			for each (var html:String in ["<b>abc<\b>", "a < b", "a<foo>b</foo>c", "a&lt;b", "a<>b", "a<\b>b"])
			{
				t.htmlText = html;
				trace(t.length, "[" + t.text + "]");
			}

			for each (var aa:String in ["normal", "advanced"])
			{
				t = field();
				t.antiAliasType = aa;
				t.width = 64;
				t.height = 64;
				t.multiline = true;
				t.htmlText = "<u>  </u> <a href='event:go'><font color='#ff0000'><u>   </u></font></a><br>     ";
				var fmt:TextFormat = new TextFormat();
				fmt.underline = true;
				t.setTextFormat(fmt, t.length - 4, t.length - 1);
				t.x = aa == "normal" ? 0 : 80;
				addChild(t);

				t = field();
				t.antiAliasType = aa;
				t.text = " \t ";
				t.setTextFormat(fmt);
				t.x = aa == "normal" ? 0 : 80;
				t.y = 75;
				addChild(t);
			}
			for each (var scale:Number in [0.5, 1, 2])
			{
				t = field();
				t.htmlText = "<u>    </u>";
				t.x = 160;
				t.y = 25 * scale;
				t.scaleX = t.scaleY = scale;
				addChild(t);
			}

		}

		private function field():TextField
		{
			var t:TextField = new TextField();
			t.embedFonts = true;
			t.defaultTextFormat = new TextFormat("Probe", 20, 0x112233);
			return t;
		}
	}
}
