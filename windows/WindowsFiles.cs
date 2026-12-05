using System;
using System.IO;
using System.Collections.Specialized;
using System.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using COMData=System.Runtime.InteropServices.ComTypes.IDataObject;
internal static class WindowsFiles {
    [ComImport,Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem {void BindToHandler(IntPtr context,ref Guid handler,ref Guid iid,[MarshalAs(UnmanagedType.Interface)]out object result);}
    [StructLayout(LayoutKind.Sequential)] struct Point { public int x,y; }
    [ComImport,Guid("00000122-0000-0000-C000-000000000046"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDropTarget {
        void DragEnter(COMData data,uint keys,Point pt,ref uint effect);
        void DragOver(uint keys,Point pt,ref uint effect);
        void DragLeave();
        void Drop(COMData data,uint keys,Point pt,ref uint effect);
    }
    [DllImport("shell32.dll",CharSet=CharSet.Unicode,PreserveSig=false)]
    static extern void SHCreateItemFromParsingName(string path,IntPtr context,ref Guid iid,out IShellItem result);
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct FileOp {public IntPtr hwnd;public uint func;[MarshalAs(UnmanagedType.LPWStr)]public string from;[MarshalAs(UnmanagedType.LPWStr)]public string to;public ushort flags;[MarshalAs(UnmanagedType.Bool)]public bool aborted;public IntPtr mappings;public IntPtr title;}
    [DllImport("shell32.dll",CharSet=CharSet.Unicode)]static extern int SHFileOperation(ref FileOp op);
    [STAThread] static int Main(string[] args){
        try{return Run(args);}catch(Exception ex){Console.Error.WriteLine(ex.Message);return 1;}
    }
    public static int Run(string[] args){
        if(args[0]=="paste"){
            var clip=Clipboard.GetDataObject();if(clip==null||!clip.GetDataPresent(DataFormats.FileDrop))return 0;
            var preferred=clip.GetData("Preferred DropEffect") as MemoryStream;
            Console.WriteLine(preferred!=null && preferred.ToArray().Length>=4 && BitConverter.ToUInt32(preferred.ToArray(),0)==2?"move":"copy");
            foreach(string file in Clipboard.GetFileDropList())Console.WriteLine(Convert.ToBase64String(Encoding.UTF8.GetBytes(file)));
            return 0;
        }
        var paths=new StringCollection();string line;
        while((line=Console.ReadLine())!=null){
            string f=Encoding.UTF8.GetString(Convert.FromBase64String(line));
            if(!File.Exists(f)&&!Directory.Exists(f))throw new IOException("File no longer exists");paths.Add(f);
        }
        if(paths.Count==0)return 1;
        if(args[0]=="trash-location"){
            foreach(string file in paths){
                var root=Path.GetPathRoot(file);
                if(String.IsNullOrEmpty(root)||root.StartsWith(@"\\")){Console.WriteLine("unverified");return 0;}
                var type=new DriveInfo(root).DriveType;
                if(type!=DriveType.Fixed&&type!=DriveType.Removable&&type!=DriveType.Ram){Console.WriteLine("unverified");return 0;}
            }
            Console.WriteLine("local");return 0;
        }
        if(args[0]=="rename-entry"){if(paths.Count!=1)return 1;if(Directory.Exists(paths[0]))Directory.Move(paths[0],args[1]);else File.Move(paths[0],args[1]);return 0;}
        if(args[0]=="shell-copy"||args[0]=="shell-move"){
            var names=new string[paths.Count];paths.CopyTo(names,0);
            var op=new FileOp{func=args[0]=="shell-copy"?2u:1u,from=String.Join("\0",names)+"\0\0",to=args[1]+"\0\0",flags=0x48};
            var status=SHFileOperation(ref op);if(status!=0||op.aborted)throw new IOException("Windows file operation was interrupted ("+status+")");return 0;
        }
        var data=new DataObject();data.SetFileDropList(paths);
        if(args[0]=="cut"||args[0]=="copy"){
            data.SetData("Preferred DropEffect",new MemoryStream(BitConverter.GetBytes((uint)(args[0]=="cut"?2:1))));
            Clipboard.SetDataObject(data,true,8,40);return 0;
        }
        var iid=typeof(IShellItem).GUID;IShellItem item;
        SHCreateItemFromParsingName(args[1],IntPtr.Zero,ref iid,out item);
        Guid handler=new Guid("3981E225-FE20-11D3-8B66-00C04F6837D5"),drop=typeof(IDropTarget).GUID;object target;
        item.BindToHandler(IntPtr.Zero,ref handler,ref drop,out target);
        var receiver=(IDropTarget)target;uint effect=1;var pt=new Point();
        receiver.DragEnter((COMData)data,8,pt,ref effect);
        if((effect&1)==0){receiver.DragLeave();throw new IOException("Destination does not accept copies");}
        receiver.Drop((COMData)data,8,pt,ref effect);return 0;
    }
}
