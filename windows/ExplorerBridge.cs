using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;

// Windows shell selection and no-overwrite file moves. No installation or registration.
internal static class ExplorerBridge {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder s,int n);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    static string Encode(string s){return Convert.ToBase64String(Encoding.UTF8.GetBytes(s));}
    static string Decode(string s){return Encoding.UTF8.GetString(Convert.FromBase64String(s));}
    static string Class(IntPtr w){var s=new StringBuilder(96);GetClassName(w,s,s.Capacity);return s.ToString();}
    static bool Down(int key){return (GetAsyncKeyState(key)&0x8000)!=0;}
    static string Selected(IntPtr handle,string kind){
        var focus=AutomationElement.FocusedElement;
        if(focus==null)return null;
        var type=focus.Current.ControlType;
        if(type!=ControlType.ListItem && type!=ControlType.DataItem && type!=ControlType.List && type!=ControlType.Pane)return null;
        dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
        try{
            if(kind=="Progman"||kind=="WorkerW"){
                var item=focus;
                object pattern;
                if(!item.TryGetCurrentPattern(SelectionItemPattern.Pattern,out pattern) || !((SelectionItemPattern)pattern).Current.IsSelected)return null;
                string display=item.Current.Name;
                dynamic desktop=shell.NameSpace(0),resolved=desktop.ParseName(display);
                if(resolved!=null && File.Exists((string)resolved.Path))return (string)resolved.Path;
                string match=null;
                foreach(dynamic icon in desktop.Items()){
                    if(!String.Equals((string)icon.Name,display,StringComparison.OrdinalIgnoreCase))continue;
                    string candidatePath=(string)icon.Path;
                    if(!File.Exists(candidatePath))continue;
                    if(match!=null)return null;
                    match=candidatePath;
                }
                return match;
            }
            string candidate=null;
            foreach(dynamic window in shell.Windows()){
                try{
                    if((long)window.HWND!=handle.ToInt64())continue;
                    dynamic doc=window.Document,items=doc.SelectedItems();
                    if(items.Count<1)continue;
                    dynamic item=doc.FocusedItem;
                    string file=(string)items.Item(0).Path;
                    if(item!=null && (string)item.Name==focus.Current.Name)file=(string)item.Path;
                    if(candidate!=null && candidate!=file)return null;
                    candidate=file;
                }catch(COMException){}
            }
            return candidate;
        }finally{Marshal.FinalReleaseComObject(shell);}
    }
    static void Watch(string flags,int pid){
        bool space=flags.Contains("space"),middle=flags.Contains("middle"),sent=false;
        int key=0;IntPtr target=IntPtr.Zero;var clock=new Stopwatch();
        using(var parent=Process.GetProcessById(pid)){
            while(!parent.HasExited){
                IntPtr w=GetForegroundWindow();string kind=Class(w);
                bool shell=kind=="CabinetWClass"||kind=="ExploreWClass"||kind=="Progman"||kind=="WorkerW";
                int pressed=!shell?0:space&&Down(32)?32:middle&&Down(4)?4:0;
                if(pressed!=key||target!=w){
                    if(sent)Console.WriteLine("hide");sent=false;key=pressed;target=w;clock.Restart();
                }
                if(key!=0&&!sent&&clock.ElapsedMilliseconds>=180){
                    sent=true;
                    try{string file=Selected(w,kind);if(file!=null&&File.Exists(file)&&Down(key)&&GetForegroundWindow()==w)Console.WriteLine("show "+Encode(file));}catch(Exception){}
                }
                Thread.Sleep(key==0?55:20);
            }
        }
    }
    [STAThread] static int Main(string[] args){
        if(args.Length==3 && args[0]=="peek"){Watch(args[1],int.Parse(args[2]));return 0;}
        if(args.Length!=1||args[0]!="rename")return 2;
        string line;
        while((line=Console.ReadLine())!=null){
            var fields=line.Split('\t');
            try{File.Move(Decode(fields[0]),Decode(fields[1]));Console.WriteLine("ok");}
            catch(Exception e){Console.WriteLine("error "+Encode(e.Message));return 1;}
        }
        return 0;
    }
}
