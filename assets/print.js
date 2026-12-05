const query=new URLSearchParams(location.search);document.title=query.get('name');document.querySelector('img').src=query.get('url');
